const { App, Notice, Plugin, PluginSettingTab, Setting, requestUrl } = require("obsidian");

const DEFAULT_SETTINGS = {
  autoAppend: true,
  transcriptHeading: "## Transcript",
  minTranscriptLength: 1000,
  requireYouTube: true,
  scanOnLoad: true,
  scanFolder: "Clippings",
  scanRecentLimit: 50,
  appendDelayMs: 6000,
  startupScanPasses: 8,
  startupScanIntervalMs: 30000
};

const CONTENT_HEADINGS = [
  "## Transcript",
  "## Translation",
  "## Translate",
  "## 翻译",
  "## 字幕"
];

module.exports = class DefuddleTranscriptFallbackPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.pending = new Map();
    this.processing = new Set();
    this.startupScanTimeoutId = null;
    this.startupScanPassesRemaining = 0;
    this.recentAttempts = Array.isArray(this.settings.recentAttempts)
      ? this.settings.recentAttempts.slice(0, 20)
      : [];

    this.addCommand({
      id: "append-defuddle-transcript-current-note",
      name: "Append Defuddle transcript to current note",
      callback: () => this.appendTranscriptToActiveFile()
    });

    this.registerEvent(
      this.app.vault.on("create", (file) => this.scheduleFileCheck(file))
    );

    this.registerEvent(
      this.app.vault.on("modify", (file) => this.scheduleFileCheck(file))
    );

    this.addSettingTab(new DefuddleTranscriptFallbackSettingTab(this.app, this));

    if (this.settings.autoAppend && this.settings.scanOnLoad) {
      this.startupScanPassesRemaining = this.settings.startupScanPasses;
      this.scheduleStartupScan(5000);
    }
  }

  onunload() {
    if (this.startupScanTimeoutId) {
      window.clearTimeout(this.startupScanTimeoutId);
    }

    for (const timeoutId of this.pending.values()) {
      window.clearTimeout(timeoutId);
    }
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  async savePluginData() {
    await this.saveData(Object.assign({}, this.settings, {
      recentAttempts: this.recentAttempts
    }));
  }

  recordAttempt(file, result, detail = "") {
    this.recentAttempts.unshift({
      time: new Date().toISOString(),
      file: file.path,
      result,
      detail
    });
    this.recentAttempts = this.recentAttempts.slice(0, 20);
    this.savePluginData().catch((error) => {
      console.warn(`Defuddle could not save status: ${error.message}`);
    });
  }

  scheduleStartupScan(delayMs) {
    if (this.startupScanPassesRemaining <= 0) {
      return;
    }

    this.startupScanTimeoutId = window.setTimeout(async () => {
      this.startupScanTimeoutId = null;
      this.startupScanPassesRemaining -= 1;
      await this.scanRecentYouTubeNotes();
      this.scheduleStartupScan(this.settings.startupScanIntervalMs);
    }, delayMs);
  }

  scheduleFileCheck(file) {
    if (!this.settings.autoAppend || file.extension !== "md") {
      return;
    }

    const oldTimeoutId = this.pending.get(file.path);
    if (oldTimeoutId) {
      window.clearTimeout(oldTimeoutId);
    }

    const timeoutId = window.setTimeout(() => {
      this.pending.delete(file.path);
      this.appendTranscriptToFile(file, { silent: true, trigger: "event" });
    }, this.settings.appendDelayMs);

    this.pending.set(file.path, timeoutId);
  }

  async scanRecentYouTubeNotes() {
    const markdownFiles = this.app.vault.getMarkdownFiles
      ? this.app.vault.getMarkdownFiles()
      : [];
    const scanFolder = normalizeFolder(this.settings.scanFolder);
    const candidates = markdownFiles
      .filter((file) => !scanFolder || file.path.startsWith(`${scanFolder}/`))
      .sort((a, b) => (b.stat?.mtime || 0) - (a.stat?.mtime || 0))
      .slice(0, this.settings.scanRecentLimit);

    for (const file of candidates) {
      if (this.processing.has(file.path)) {
        continue;
      }

      try {
        const content = await this.app.vault.read(file);
        if (findYouTubeUrl(content) && !hasGoodTranscript(content, this.settings)) {
          await this.appendTranscriptToFile(file, { silent: true, trigger: "scan" });
        }
      } catch (error) {
        console.warn(`Defuddle startup scan skipped ${file.path}: ${error.message}`);
        this.recordAttempt(file, "scan-error", error.message);
      }
    }
  }

  async appendTranscriptToActiveFile() {
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension !== "md") {
      new Notice("Open a Markdown note first.");
      return;
    }

    await this.appendTranscriptToFile(file, { silent: false, force: true });
  }

  async appendTranscriptToFile(file, options = {}) {
    if (this.processing.has(file.path)) {
      return;
    }

    this.processing.add(file.path);

    try {
      const content = await this.app.vault.read(file);
      const sourceUrl = findYouTubeUrl(content);

      if (!sourceUrl) {
        if (!options.silent && this.settings.requireYouTube) {
          new Notice("No YouTube URL found in this note.");
        }
        this.recordAttempt(file, "skipped", "No YouTube URL found");
        return;
      }

      if (!options.force && hasGoodTranscript(content, this.settings)) {
        this.recordAttempt(file, "skipped", "Existing transcript or translation section is already usable");
        return;
      }

      const defuddleMarkdown = await fetchDefuddleMarkdown(sourceUrl, this.settings);
      const transcript = extractTranscript(defuddleMarkdown.text, this.settings);

      if (!transcript || transcript.length < this.settings.minTranscriptLength) {
        if (!options.silent) {
          new Notice("Defuddle did not return a usable transcript.");
        }
        this.recordAttempt(
          file,
          "failed",
          `Defuddle response length ${defuddleMarkdown.text.length}, extracted transcript length ${transcript.length}, url ${defuddleMarkdown.url}`
        );
        return;
      }

      const nextContent = mergeTranscript(content, transcript, this.settings);
      if (nextContent !== content) {
        await this.app.vault.modify(file, nextContent);
        this.recordAttempt(file, "appended", `${options.trigger || "manual"} appended ${transcript.length} characters`);
        if (!options.silent) {
          new Notice("Defuddle transcript appended.");
        }
      } else {
        this.recordAttempt(file, "skipped", "Merged content was unchanged");
      }
    } catch (error) {
      if (!options.silent) {
        new Notice(`Defuddle transcript failed: ${error.message}`);
      }
      console.error(error);
      this.recordAttempt(file, "error", error.message);
    } finally {
      this.processing.delete(file.path);
    }
  }
};

function findYouTubeUrl(content) {
  const patterns = [
    /source:\s*["']?(https?:\/\/(?:www\.)?youtube\.com\/watch\?[^"'\s]+)["']?/i,
    /url:\s*["']?(https?:\/\/(?:www\.)?youtube\.com\/watch\?[^"'\s]+)["']?/i,
    /https?:\/\/(?:www\.)?youtube\.com\/watch\?[^\s<>)"']+/i,
    /https?:\/\/youtu\.be\/[^\s<>)"']+/i
  ];

  for (const pattern of patterns) {
    const match = content.match(pattern);
    if (match) {
      return normalizeYouTubeUrl(match[1] || match[0]);
    }
  }

  return null;
}

function normalizeYouTubeUrl(url) {
  const parsed = new URL(url);

  if (parsed.hostname === "youtu.be") {
    const id = parsed.pathname.replace(/^\/+/, "");
    return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
  }

  const id = parsed.searchParams.get("v");
  if (!id) {
    return url;
  }

  return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
}

function hasGoodTranscript(content, settings) {
  const heading = findFirstHeading(content, getContentHeadings(settings));
  if (!heading) {
    return false;
  }

  const transcript = content.slice(heading.index);
  const timestampCount = (transcript.match(/\*\*\d{1,2}:\d{2}(?::\d{2})?\*\*/g) || []).length;
  return transcript.length >= settings.minTranscriptLength || timestampCount >= 8;
}

async function fetchDefuddleMarkdown(sourceUrl, settings) {
  const urls = getDefuddleUrls(sourceUrl);
  const responses = [];

  for (const url of urls) {
    const response = await requestUrl({ url, method: "GET" });

    if (response.status < 200 || response.status >= 300) {
      responses.push({ url, status: response.status, text: "" });
      continue;
    }

    const text = response.text || "";
    const transcript = extractTranscript(text, settings);
    if (transcript && transcript.length >= settings.minTranscriptLength) {
      return { url, text };
    }

    responses.push({ url, status: response.status, text });
  }

  const best = responses
    .filter((response) => response.status >= 200 && response.status < 300)
    .sort((a, b) => b.text.length - a.text.length)[0];

  if (best) {
    return { url: best.url, text: best.text };
  }

  const statuses = responses.map((response) => `${response.url} HTTP ${response.status}`).join("; ");
  throw new Error(`Defuddle returned no successful response: ${statuses}`);
}

function getDefuddleUrls(sourceUrl) {
  return [
    `https://defuddle.md/${sourceUrl}`,
    `https://defuddle.md/${encodeURIComponent(sourceUrl)}`
  ].filter((url, index, urls) => urls.indexOf(url) === index);
}

function extractTranscript(markdown, settings) {
  const heading = findFirstHeading(markdown, getContentHeadings(settings));
  if (!heading) {
    return "";
  }

  return markdown.slice(heading.index).trim();
}

function mergeTranscript(content, transcript, settings) {
  const heading = findFirstHeading(content, getContentHeadings(settings));
  const separator = content.endsWith("\n") ? "\n" : "\n\n";

  if (!heading) {
    return `${content}${separator}${transcript}\n`;
  }

  if (hasGoodTranscript(content, settings)) {
    return content;
  }

  return `${content.slice(0, heading.index).trimEnd()}\n\n${transcript}\n`;
}

function getContentHeadings(settings) {
  return [
    settings.transcriptHeading,
    ...CONTENT_HEADINGS
  ]
    .map((heading) => heading.trim())
    .filter(Boolean)
    .filter((heading, index, headings) => headings.indexOf(heading) === index);
}

function findFirstHeading(content, headings) {
  let first = null;

  for (const heading of headings) {
    const headingPattern = new RegExp(`^${escapeRegExp(heading)}\\s*$`, "m");
    const match = content.match(headingPattern);
    if (match && match.index != null && (!first || match.index < first.index)) {
      first = { heading, index: match.index };
    }
  }

  return first;
}

function normalizeFolder(folder) {
  return String(folder || "")
    .trim()
    .replace(/^\/+|\/+$/g, "");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

class DefuddleTranscriptFallbackSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Defuddle Transcript Fallback" });

    new Setting(containerEl)
      .setName("Auto append transcripts")
      .setDesc("When Web Clipper creates or modifies a YouTube note, append a Defuddle transcript if missing.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoAppend)
          .onChange(async (value) => {
            this.plugin.settings.autoAppend = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Transcript heading")
      .setDesc("The heading used to detect and append transcripts.")
      .addText((text) =>
        text
          .setPlaceholder("## Transcript")
          .setValue(this.plugin.settings.transcriptHeading)
          .onChange(async (value) => {
            this.plugin.settings.transcriptHeading = value.trim() || DEFAULT_SETTINGS.transcriptHeading;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Minimum transcript length")
      .setDesc("If an existing transcript section is shorter than this, the plugin replaces it with Defuddle's transcript.")
      .addText((text) =>
        text
          .setPlaceholder("1000")
          .setValue(String(this.plugin.settings.minTranscriptLength))
          .onChange(async (value) => {
            const parsed = Number.parseInt(value, 10);
            this.plugin.settings.minTranscriptLength = Number.isFinite(parsed)
              ? parsed
              : DEFAULT_SETTINGS.minTranscriptLength;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Scan recent notes on load")
      .setDesc("When Obsidian starts, scan recent clipping notes and append missing Defuddle transcripts.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.scanOnLoad)
          .onChange(async (value) => {
            this.plugin.settings.scanOnLoad = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Scan folder")
      .setDesc("Only scan this folder on load. Leave empty to scan the whole vault.")
      .addText((text) =>
        text
          .setPlaceholder("Clippings")
          .setValue(this.plugin.settings.scanFolder)
          .onChange(async (value) => {
            this.plugin.settings.scanFolder = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Recent note scan limit")
      .setDesc("How many recent notes to inspect when Obsidian starts.")
      .addText((text) =>
        text
          .setPlaceholder("50")
          .setValue(String(this.plugin.settings.scanRecentLimit))
          .onChange(async (value) => {
            const parsed = Number.parseInt(value, 10);
            this.plugin.settings.scanRecentLimit = Number.isFinite(parsed) && parsed > 0
              ? parsed
              : DEFAULT_SETTINGS.scanRecentLimit;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Append delay")
      .setDesc("Milliseconds to wait after Web Clipper writes a note before checking it.")
      .addText((text) =>
        text
          .setPlaceholder("6000")
          .setValue(String(this.plugin.settings.appendDelayMs))
          .onChange(async (value) => {
            const parsed = Number.parseInt(value, 10);
            this.plugin.settings.appendDelayMs = Number.isFinite(parsed) && parsed >= 1000
              ? parsed
              : DEFAULT_SETTINGS.appendDelayMs;
            await this.plugin.saveSettings();
          })
      );
  }
}
