import type { ChartFocusType, CustomSongRecord, SongMeta, StructureSummary } from '../types/game';
import { AudioEngine } from '../audio/audioEngine';
import { CURRENT_CHART_VERSION, matchBundledTrackProfile } from '../charts/bundledTrackCatalog';
import {
  ARC_LABELS,
  CHART_FOCUS_LABELS,
  FOCUS_ORDER,
  SECTION_ROLE_COLORS,
} from '../charts/chartLabels';
import { parseChartAuto } from '../charts/chartParsers';
import { resolveOrGeneratePattern } from '../charts/patternResolver';
import { saveCustomSong } from '../storage/customSongDb';
import { pairBatchFiles, parseTrackFilename, type BatchPairItem } from './batchImportUtils';

export interface ImportedSongPayload {
  meta: SongMeta;
  buffer: AudioBuffer;
  replacedExistingId?: string;
}

const SAMPLE_MEMO_CHART = `t=128
o=0
diff=EXT
level=6

①□□② |①-②-|
□③④□ |③-④-|
□□□□ |----|
□□□□ |----|

□□□□ |----|
①□□② |①②--|
□③④□ |--③④|
□□□□ |----|`;

const CUSTOM_PALETTES = [
  { primary: '#00f0ff', secondary: '#0099bb', accent: '#ffd15c', bg: '#08131a' },
  { primary: '#ff2a9d', secondary: '#ff70b8', accent: '#ffd15c', bg: '#160914' },
  { primary: '#8b5cf6', secondary: '#00f0ff', accent: '#ff2a9d', bg: '#120a1f' },
  { primary: '#ffd15c', secondary: '#ff7a33', accent: '#00f0ff', bg: '#18100a' },
];

interface BatchQueueEntry extends BatchPairItem<File> {
  uid: string;
  status: 'queued' | 'processing' | 'done' | 'error';
  badgeLabel: string;
  badgeType: 'pkg' | 'chart' | 'auto' | 'vault';
  detail: string;
}

export function openImportModal(
  audio: AudioEngine,
  existingCustomSongs: readonly SongMeta[],
  onImported: (imported: ImportedSongPayload[]) => void,
): void {
  const existingByHash = new Map<string, SongMeta>();
  for (const s of existingCustomSongs) {
    if (s.fileHash) existingByHash.set(s.fileHash, s);
  }

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  backdrop.innerHTML = `
    <div class="modal-sheet" role="dialog" aria-modal="true" aria-label="Import Custom Songs">
      <div class="modal-header">
        <h2 class="modal-title">IMPORT TRACK // LOCAL + PACKAGED PATTERNS</h2>
        <button class="btn btn-icon" id="close-import" aria-label="Close">X</button>
      </div>

      <div class="import-policy-banner">
        <strong>LOCAL-ONLY AUDIO · SERVER-PACKAGED v3 PATTERNS</strong> — Audio files stay strictly on your device (never uploaded). Matching songs automatically load their tuned package pattern &amp; direct onset beat-lock; re-importing the exact same file always restores the exact same pattern &amp; sync.
      </div>

      <div class="mode-tabs" role="tablist">
        <button type="button" class="mode-tab active" data-import-tab="batch">BATCH IMPORT (MULTI-FILE)</button>
        <button type="button" class="mode-tab" data-import-tab="single">SINGLE TRACK + CUSTOM CHART</button>
      </div>

      <!-- ==================== BATCH IMPORT TAB ==================== -->
      <div id="tab-batch-body" style="display:flex;flex-direction:column;gap:12px;">
        <section class="section-card">
          <div class="section-heading">1. Select or Drop Multiple Audio / MP4 + Chart Files</div>
          <div class="batch-dropzone" id="batch-dropzone">
            <div class="batch-drop-title">DROP MULTIPLE SONGS HERE OR TAP TO BROWSE</div>
            <div class="setting-hint">
              Supports MP3, M4A, WAV, OGG, FLAC, AAC, MP4. Packaged tracks auto-apply tuned Konami jubeat 2/3/4-button choreography &amp; direct 5ms waveform onset locking. Duplicate files update cleanly in place.
            </div>
            <input
              type="file"
              id="batch-file-input"
              multiple
              accept="audio/*,video/mp4,video/webm,.mp3,.wav,.m4a,.ogg,.flac,.aac,.mp4,.webm,.json,.txt,.jubeat"
              style="margin-top:6px;"
            />
          </div>

          <div class="form-grid">
            <div class="field">
              <label for="batch-default-artist">Default Artist (if not in filename)</label>
              <input type="text" id="batch-default-artist" value="Custom Import" placeholder="Custom Import" />
            </div>
            <div class="field">
              <label for="batch-default-offset">Track Offset Override (ms)</label>
              <input type="number" id="batch-default-offset" min="-5000" max="5000" value="0" />
            </div>
          </div>
        </section>

        <section class="section-card" id="batch-queue-card" style="display:none;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span class="section-heading" id="batch-queue-heading">QUEUE (0 TRACKS)</span>
            <button type="button" class="btn" id="btn-clear-batch" style="padding:4px 9px;font-size:10px;">CLEAR QUEUE</button>
          </div>
          <div class="batch-progress-track" id="batch-progress-wrap" style="display:none;">
            <div class="batch-progress-fill" id="batch-progress-fill" style="width:0%"></div>
          </div>
          <div class="batch-list" id="batch-list"></div>
        </section>

        <div class="status-msg" id="batch-status">Choose multiple audio/MP4 files to batch import into your local 4×4 setlist.</div>

        <div style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn" id="cancel-batch">CANCEL</button>
          <button type="button" class="btn btn-primary" id="run-batch-import" disabled>IMPORT ALL (0)</button>
        </div>
      </div>

      <!-- ==================== SINGLE TRACK TAB ==================== -->
      <div id="tab-single-body" style="display:none;flex-direction:column;gap:12px;">
        <section class="section-card">
          <div class="section-heading">1. Choose Audio / MP4 File</div>
          <input type="file" id="audio-file-input" accept="audio/*,video/mp4,video/webm,.mp3,.wav,.m4a,.ogg,.flac,.aac,.mp4,.webm" />
          <div class="form-grid">
            <div class="field">
              <label for="song-title-input">Title</label>
              <input type="text" id="song-title-input" placeholder="My Track" />
            </div>
            <div class="field">
              <label for="song-artist-input">Artist</label>
              <input type="text" id="song-artist-input" placeholder="Custom Artist" value="Custom Import" />
            </div>
            <div class="field">
              <label for="song-bpm-input">BPM (auto / packaged)</label>
              <input type="number" id="song-bpm-input" min="40" max="300" value="128" />
            </div>
            <div class="field">
              <label for="song-offset-input">Track Sync Offset (ms)</label>
              <input type="number" id="song-offset-input" min="-5000" max="5000" value="0" />
            </div>
            <div class="field field-full">
              <label for="song-style-select">Pattern Style (Focus)</label>
              <select id="song-style-select">
                <option value="">Auto (recommended)</option>
                ${FOCUS_ORDER.map(
                  (f) => `<option value="${f}">${escapeHtml(CHART_FOCUS_LABELS[f])}</option>`,
                ).join('')}
              </select>
            </div>
          </div>
        </section>

        <section class="section-card">
          <div class="section-heading">2. Beatmap Chart Source</div>
          <div class="mode-tabs">
            <button type="button" class="mode-tab active" data-mode="auto">v4 ADAPTIVE / PACKAGED</button>
            <button type="button" class="mode-tab" data-mode="custom">IMPORT JSON / MEMO</button>
          </div>

          <div id="mode-auto-panel" class="setting-hint">
            Locks every note directly to real 5ms acoustic transients (zero drift) and adapts structure &amp; Konami jubeat 2/3/4-button choreography automatically.
          </div>

          <div id="mode-custom-panel" style="display:none;flex-direction:column;gap:8px;">
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <input type="file" id="chart-file-input" accept=".json,.txt,.jubeat" />
              <button type="button" class="btn" id="btn-sample-memo" style="padding:6px 10px;font-size:12px;">Load Sample Memo</button>
            </div>
            <div class="field">
              <label for="chart-text-input">Paste JSON or jubeat Memo Text</label>
              <textarea id="chart-text-input" placeholder="Paste JSON beatmap or jubeat Memo (①□□② |①-②-|)..."></textarea>
            </div>
          </div>
        </section>

        <div class="status-msg" id="import-status">Select an audio file to inspect its beat sync &amp; packaged pattern.</div>
        <div id="structure-strip" class="structure-strip" style="display:none;" aria-label="Detected song sections"></div>

        <div style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn" id="cancel-import">CANCEL</button>
          <button type="button" class="btn btn-primary" id="save-import" disabled>ADD TO SETLIST</button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  // ==================== TOP-LEVEL TAB SWITCHING ====================
  const tabBtns = backdrop.querySelectorAll<HTMLButtonElement>('[data-import-tab]');
  const batchBody = backdrop.querySelector<HTMLElement>('#tab-batch-body')!;
  const singleBody = backdrop.querySelector<HTMLElement>('#tab-single-body')!;

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.importTab as 'batch' | 'single';
      tabBtns.forEach((b) => b.classList.toggle('active', b === btn));
      batchBody.style.display = target === 'batch' ? 'flex' : 'none';
      singleBody.style.display = target === 'single' ? 'flex' : 'none';
    });
  });

  // ==================== BATCH IMPORT LOGIC ====================
  const batchDropzone = backdrop.querySelector<HTMLElement>('#batch-dropzone')!;
  const batchFileInput = backdrop.querySelector<HTMLInputElement>('#batch-file-input')!;
  const batchArtistInput = backdrop.querySelector<HTMLInputElement>('#batch-default-artist')!;
  const batchOffsetInput = backdrop.querySelector<HTMLInputElement>('#batch-default-offset')!;
  const batchQueueCard = backdrop.querySelector<HTMLElement>('#batch-queue-card')!;
  const batchQueueHeading = backdrop.querySelector<HTMLElement>('#batch-queue-heading')!;
  const batchListEl = backdrop.querySelector<HTMLElement>('#batch-list')!;
  const batchStatusEl = backdrop.querySelector<HTMLElement>('#batch-status')!;
  const batchProgressWrap = backdrop.querySelector<HTMLElement>('#batch-progress-wrap')!;
  const batchProgressFill = backdrop.querySelector<HTMLElement>('#batch-progress-fill')!;
  const runBatchBtn = backdrop.querySelector<HTMLButtonElement>('#run-batch-import')!;
  const clearBatchBtn = backdrop.querySelector<HTMLButtonElement>('#btn-clear-batch')!;

  let batchQueue: BatchQueueEntry[] = [];
  let batchRunning = false;

  const setBatchStatus = (msg: string, isError = false) => {
    batchStatusEl.textContent = msg;
    batchStatusEl.classList.toggle('error', isError);
  };

  const renderBatchQueue = () => {
    batchQueueCard.style.display = batchQueue.length > 0 ? 'flex' : 'none';
    batchQueueHeading.textContent = `QUEUE (${batchQueue.length} TRACK${batchQueue.length === 1 ? '' : 'S'})`;
    runBatchBtn.disabled = batchRunning || batchQueue.length === 0;
    runBatchBtn.textContent = batchRunning ? 'IMPORTING...' : `IMPORT ALL (${batchQueue.length})`;
    clearBatchBtn.disabled = batchRunning;

    batchListEl.innerHTML = batchQueue
      .map(
        (item) => `
          <div class="batch-row batch-status-${item.status}">
            <div class="batch-row-info">
              <div class="batch-row-title">${escapeHtml(item.title)}</div>
              <div class="batch-row-meta">
                <span>${escapeHtml(item.artist)}</span>
                <span class="batch-chip chip-${item.badgeType}">
                  ${escapeHtml(item.badgeLabel)}
                </span>
                <span class="batch-detail">${escapeHtml(item.detail)}</span>
              </div>
            </div>
            ${
              !batchRunning
                ? `<button type="button" class="batch-remove-btn" data-remove-uid="${item.uid}" aria-label="Remove">×</button>`
                : ''
            }
          </div>
        `,
      )
      .join('');

    batchListEl.querySelectorAll<HTMLButtonElement>('[data-remove-uid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        batchQueue = batchQueue.filter((q) => q.uid !== btn.dataset.removeUid);
        renderBatchQueue();
        if (batchQueue.length === 0) {
          setBatchStatus('Queue cleared. Select multiple audio/MP4 files to batch import.');
        }
      });
    });
  };

  const appendBatchFiles = (fileList: FileList | File[]) => {
    if (batchRunning) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const defaultArtist = batchArtistInput.value.trim() || 'Custom Import';
    const { items, ignoredCount } = pairBatchFiles(files, defaultArtist);

    const existingNames = new Set(batchQueue.map((q) => q.audioFile.name.toLowerCase()));
    let added = 0;
    let packagedCount = 0;
    for (const item of items) {
      if (existingNames.has(item.audioFile.name.toLowerCase())) continue;
      existingNames.add(item.audioFile.name.toLowerCase());
      const matchedPkg = matchBundledTrackProfile(item.audioFile.name, item.title, item.artist);
      if (matchedPkg) packagedCount++;
      batchQueue.push({
        ...item,
        title: matchedPkg ? matchedPkg.title : item.title,
        artist: matchedPkg ? matchedPkg.artist : item.artist,
        uid: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        status: 'queued',
        badgeType: item.chartFile ? 'chart' : matchedPkg ? 'pkg' : 'auto',
        badgeLabel: item.chartFile
          ? `CHART: ${item.chartFile.name}`
          : matchedPkg
            ? `PACKAGED · ${matchedPkg.bpm} BPM`
            : 'v3 ONSET-LOCKED',
        detail: `${(item.audioFile.size / (1024 * 1024)).toFixed(1)} MB · ${matchedPkg ? '2/3/4P Tuned' : 'Ready'}`,
      });
      added++;
    }

    renderBatchQueue();
    if (added === 0 && ignoredCount > 0) {
      setBatchStatus('No supported audio/MP4 files detected in selection.', true);
    } else {
      const paired = batchQueue.filter((q) => q.chartFile !== null).length;
      const pkgNote = packagedCount > 0 ? ` · ${packagedCount} matched server-packaged patterns` : '';
      setBatchStatus(
        `Queued ${batchQueue.length} track(s)${pkgNote}${paired > 0 ? ` · ${paired} custom chart(s)` : ''}${ignoredCount > 0 ? ` · ${ignoredCount} non-audio skipped` : ''}. Tap IMPORT ALL to process.`,
      );
    }
  };

  batchFileInput.addEventListener('change', () => {
    if (batchFileInput.files) {
      appendBatchFiles(batchFileInput.files);
      batchFileInput.value = '';
    }
  });

  batchDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    batchDropzone.classList.add('drag-over');
  });
  batchDropzone.addEventListener('dragleave', () => {
    batchDropzone.classList.remove('drag-over');
  });
  batchDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    batchDropzone.classList.remove('drag-over');
    if (e.dataTransfer?.files) {
      appendBatchFiles(e.dataTransfer.files);
    }
  });

  clearBatchBtn.addEventListener('click', () => {
    if (batchRunning) return;
    batchQueue = [];
    renderBatchQueue();
    setBatchStatus('Queue cleared. Choose multiple audio/MP4 files to begin.');
  });

  runBatchBtn.addEventListener('click', async () => {
    if (batchRunning || batchQueue.length === 0) return;
    batchRunning = true;
    batchProgressWrap.style.display = 'block';
    batchProgressFill.style.width = '0%';
    renderBatchQueue();

    await audio.unlock();
    const globalOffset = Number(batchOffsetInput.value) || 0;
    const imported: ImportedSongPayload[] = [];
    let failedCount = 0;

    for (let i = 0; i < batchQueue.length; i++) {
      const item = batchQueue[i];
      item.status = 'processing';
      item.detail = 'Decoding PCM & locking 5ms waveform onsets...';
      setBatchStatus(`Processing ${i + 1} / ${batchQueue.length}: "${item.title}"...`);
      renderBatchQueue();

      try {
        const rawAudioData = await item.audioFile.arrayBuffer();
        const decodedBuffer = await audio.decodeAudio(rawAudioData);

        let bpmOverride: number | undefined;
        let offsetMs = globalOffset;
        let fallbackTitle = item.title;
        let fallbackArtist = item.artist;
        let parsedCustom: ReturnType<typeof parseChartAuto> | null = null;

        if (item.chartFile) {
          const text = await item.chartFile.text();
          parsedCustom = parseChartAuto(text);
          if (parsedCustom.title) fallbackTitle = parsedCustom.title;
          if (parsedCustom.artist) fallbackArtist = parsedCustom.artist;
          if (parsedCustom.bpm) bpmOverride = Math.round(parsedCustom.bpm);
          if (parsedCustom.offsetMs !== undefined) offsetMs = Math.round(parsedCustom.offsetMs);
        }

        const resolved = await resolveOrGeneratePattern({
          rawAudioData,
          decodedBuffer,
          filename: item.audioFile.name,
          fallbackTitle,
          fallbackArtist,
          overrideBpm: bpmOverride,
          offsetMs,
          customChartsOverride: parsedCustom?.charts ?? null,
        });

        // Deduplicate cleanly by SHA-256 hash when re-importing the exact same music file!
        const existingMatch = existingByHash.get(resolved.fileHash);
        const id = existingMatch
          ? existingMatch.id
          : `custom-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`;
        const palette = resolved.jacket ?? existingMatch?.jacket ?? {
          ...CUSTOM_PALETTES[(imported.length + i) % CUSTOM_PALETTES.length],
          motif: 'custom' as const,
        };
        const meta: SongMeta = {
          id,
          title: resolved.title,
          artist: resolved.artist,
          bpm: resolved.bpm,
          durationMs: Math.round(decodedBuffer.duration * 1000),
          offsetMs: resolved.offsetMs,
          source: 'custom',
          fileHash: resolved.fileHash,
          chartVersion: CURRENT_CHART_VERSION,
          patternProfileId: resolved.profileId,
          focusType: resolved.focusType,
          arcType: resolved.arcType,
          arcConfidence: resolved.arcConfidence,
          structure: resolved.structure,
          jacket: palette,
          charts: resolved.charts,
        };

        const record: CustomSongRecord = {
          id,
          meta,
          audioData: rawAudioData,
          mimeType: item.audioFile.type || 'audio/mpeg',
          createdAt: Date.now() + i,
        };

        await saveCustomSong(record);
        existingByHash.set(resolved.fileHash, meta);
        imported.push({
          meta,
          buffer: decodedBuffer,
          replacedExistingId: existingMatch?.id,
        });

        item.title = meta.title;
        item.artist = meta.artist;
        item.status = 'done';
        const cb = resolved.extChordBreakdown;
        item.badgeType =
          resolved.matchSource === 'vault'
            ? 'vault'
            : resolved.matchSource === 'bundled_profile'
              ? 'pkg'
              : 'auto';
        item.badgeLabel =
          resolved.matchSource === 'vault'
            ? existingMatch
              ? 'UPDATED · VAULT EXACT'
              : 'VAULT EXACT MATCH'
            : resolved.matchSource === 'bundled_profile'
              ? 'PACKAGE PATTERN'
              : 'v4 ADAPTIVE';
        item.detail = `${meta.bpm} BPM · ARC ${ARC_LABELS[resolved.arcType]} · ${CHART_FOCUS_LABELS[resolved.focusType]} · 2P:${cb.double} 3P:${cb.triple} 4P:${cb.quad}`;
      } catch (err) {
        failedCount++;
        item.status = 'error';
        item.detail = `Failed: ${(err as Error).message}`;
      }

      batchProgressFill.style.width = `${Math.round(((i + 1) / batchQueue.length) * 100)}%`;
      renderBatchQueue();
    }

    batchRunning = false;
    if (imported.length > 0 && failedCount === 0) {
      close();
      onImported(imported);
    } else if (imported.length > 0) {
      setBatchStatus(
        `Imported ${imported.length} track(s), ${failedCount} failed. Close or retry failed items.`,
        true,
      );
      onImported(imported);
      runBatchBtn.disabled = false;
      runBatchBtn.textContent = 'CLOSE';
      runBatchBtn.onclick = close;
    } else {
      setBatchStatus(`All ${failedCount} file(s) failed to decode. Check audio format.`, true);
      renderBatchQueue();
    }
  });

  // ==================== SINGLE TRACK IMPORT LOGIC ====================
  const audioInput = backdrop.querySelector<HTMLInputElement>('#audio-file-input')!;
  const titleInput = backdrop.querySelector<HTMLInputElement>('#song-title-input')!;
  const artistInput = backdrop.querySelector<HTMLInputElement>('#song-artist-input')!;
  const bpmInput = backdrop.querySelector<HTMLInputElement>('#song-bpm-input')!;
  const offsetInput = backdrop.querySelector<HTMLInputElement>('#song-offset-input')!;
  const styleSelect = backdrop.querySelector<HTMLSelectElement>('#song-style-select')!;
  const structureStripEl = backdrop.querySelector<HTMLElement>('#structure-strip')!;
  const chartFileInput = backdrop.querySelector<HTMLInputElement>('#chart-file-input')!;
  const chartTextInput = backdrop.querySelector<HTMLTextAreaElement>('#chart-text-input')!;
  const statusEl = backdrop.querySelector<HTMLElement>('#import-status')!;
  const saveBtn = backdrop.querySelector<HTMLButtonElement>('#save-import')!;
  const autoPanel = backdrop.querySelector<HTMLElement>('#mode-auto-panel')!;
  const customPanel = backdrop.querySelector<HTMLElement>('#mode-custom-panel')!;
  const modeTabs = backdrop.querySelectorAll<HTMLButtonElement>('[data-mode]');

  let mode: 'auto' | 'custom' = 'auto';
  let rawAudioData: ArrayBuffer | null = null;
  let audioFileName = '';
  let audioMime = 'audio/mpeg';
  let decodedBuffer: AudioBuffer | null = null;
  let initialDetectedBpm = 128;
  let styleDropdownChanged = false;

  const setStatus = (msg: string, isError = false) => {
    statusEl.textContent = msg;
    statusEl.classList.toggle('error', isError);
  };

  const renderStructureStrip = (structure: StructureSummary | undefined, durationMs: number) => {
    structureStripEl.textContent = '';
    if (!structure || structure.sections.length === 0 || durationMs <= 0) {
      structureStripEl.style.display = 'none';
      return;
    }
    structureStripEl.style.display = 'flex';
    const fmtTime = (ms: number) => {
      const totalSec = Math.max(0, Math.round(ms / 1000));
      const m = Math.floor(totalSec / 60);
      const s = (totalSec % 60).toString().padStart(2, '0');
      return `${m}:${s}`;
    };
    for (const sec of structure.sections) {
      const seg = document.createElement('div');
      seg.className = 'structure-seg';
      const pct = Math.max(1, ((sec.endMs - sec.startMs) / durationMs) * 100);
      seg.style.width = `${pct}%`;
      seg.style.background = SECTION_ROLE_COLORS[sec.role];
      seg.title = `${sec.role} ${fmtTime(sec.startMs)}-${fmtTime(sec.endMs)}`;
      structureStripEl.appendChild(seg);
    }
  };

  const updateSinglePreviewStatus = (
    resolvedPreview: Awaited<ReturnType<typeof resolveOrGeneratePattern>>,
    durationSec: number,
  ) => {
    const existingMatch = existingByHash.get(resolvedPreview.fileHash);
    const cb = resolvedPreview.extChordBreakdown;
    const srcLabel =
      resolvedPreview.matchSource === 'vault'
        ? 'Vault Match'
        : resolvedPreview.matchSource === 'bundled_profile'
          ? 'Package Pattern'
          : 'v4 Adaptive';
    const dupNote = existingMatch ? ' (updates existing)' : '';
    const confPct = Math.round(resolvedPreview.arcConfidence * 100);
    const secCount = resolvedPreview.structure?.sections.length ?? 0;

    setStatus(
      `${srcLabel}${dupNote} · ARC ${ARC_LABELS[resolvedPreview.arcType]} (${confPct}%) · FOCUS ${CHART_FOCUS_LABELS[resolvedPreview.focusType]} · ${secCount} sections · ${resolvedPreview.bpm} BPM · EXT 2P:${cb.double}/3P:${cb.triple}/4P:${cb.quad}`,
    );
    renderStructureStrip(resolvedPreview.structure, Math.round(durationSec * 1000));
    saveBtn.textContent = existingMatch ? 'UPDATE EXISTING TRACK' : 'ADD TO SETLIST';
  };

  modeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      mode = tab.dataset.mode as 'auto' | 'custom';
      modeTabs.forEach((t) => t.classList.toggle('active', t === tab));
      autoPanel.style.display = mode === 'auto' ? 'block' : 'none';
      customPanel.style.display = mode === 'custom' ? 'flex' : 'none';
    });
  });

  backdrop.querySelector('#btn-sample-memo')?.addEventListener('click', () => {
    chartTextInput.value = SAMPLE_MEMO_CHART;
    setStatus('Loaded sample jubeat Memo chart. You can edit it or save with your audio.');
  });

  chartFileInput.addEventListener('change', async () => {
    const file = chartFileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      chartTextInput.value = text;
      const parsed = parseChartAuto(text, Number(bpmInput.value) || 128);
      if (parsed.title && !titleInput.value.trim()) titleInput.value = parsed.title;
      if (parsed.artist) artistInput.value = parsed.artist;
      if (parsed.bpm) bpmInput.value = String(Math.round(parsed.bpm));
      if (parsed.offsetMs !== undefined) offsetInput.value = String(Math.round(parsed.offsetMs));
      const count = Object.values(parsed.charts).reduce((s, c) => s + (c?.notes.length ?? 0), 0);
      setStatus(`Parsed chart file (${count} notes detected).`);
    } catch (err) {
      setStatus((err as Error).message, true);
    }
  });

  audioInput.addEventListener('change', async () => {
    const file = audioInput.files?.[0];
    if (!file) return;
    saveBtn.disabled = true;
    setStatus(`Decoding "${file.name}" & running 5ms direct onset analysis...`);
    try {
      await audio.unlock();
      rawAudioData = await file.arrayBuffer();
      audioFileName = file.name;
      audioMime = file.type || 'audio/mpeg';
      decodedBuffer = await audio.decodeAudio(rawAudioData);

      const parsedName = parseTrackFilename(file.name, artistInput.value.trim() || 'Custom Import');
      const resolvedPreview = await resolveOrGeneratePattern({
        rawAudioData,
        decodedBuffer,
        filename: file.name,
        fallbackTitle: parsedName.title,
        fallbackArtist: parsedName.artist,
      });

      titleInput.value = resolvedPreview.title;
      artistInput.value = resolvedPreview.artist;
      bpmInput.value = String(resolvedPreview.bpm);
      initialDetectedBpm = resolvedPreview.bpm;
      offsetInput.value = String(resolvedPreview.offsetMs);
      styleSelect.value = resolvedPreview.focusOverride ?? '';
      styleDropdownChanged = false;

      updateSinglePreviewStatus(resolvedPreview, decodedBuffer.duration);
      saveBtn.disabled = false;
    } catch (err) {
      rawAudioData = null;
      decodedBuffer = null;
      renderStructureStrip(undefined, 0);
      setStatus(`Could not decode audio: ${(err as Error).message}`, true);
    }
  });

  styleSelect.addEventListener('change', async () => {
    styleDropdownChanged = true;
    if (!rawAudioData || !decodedBuffer) return;
    saveBtn.disabled = true;
    setStatus('Re-choreographing track with selected Pattern Style...');
    try {
      const val = styleSelect.value;
      const focusOverride: ChartFocusType | null = val ? (val as ChartFocusType) : null;
      const resolved = await resolveOrGeneratePattern({
        rawAudioData,
        decodedBuffer,
        filename: audioFileName,
        fallbackTitle: titleInput.value.trim() || 'Untitled Custom Track',
        fallbackArtist: artistInput.value.trim() || 'Custom Import',
        focusOverride,
      });
      updateSinglePreviewStatus(resolved, decodedBuffer.duration);
    } catch (err) {
      setStatus((err as Error).message, true);
    } finally {
      saveBtn.disabled = false;
    }
  });

  saveBtn.addEventListener('click', async () => {
    if (!rawAudioData || !decodedBuffer) return;
    saveBtn.disabled = true;

    try {
      const enteredBpm = Math.max(40, Math.min(300, Number(bpmInput.value) || initialDetectedBpm));
      const userChangedBpm = enteredBpm !== initialDetectedBpm;
      const offsetMs = Number(offsetInput.value) || 0;
      const title = titleInput.value.trim() || 'Untitled Custom Track';
      const artist = artistInput.value.trim() || 'Custom Import';

      let parsedCustomCharts = null;
      if (mode === 'custom') {
        const text = chartTextInput.value.trim();
        if (!text) {
          throw new Error('Please paste or upload a JSON / Memo chart, or switch to v3 Onset-Locked.');
        }
        parsedCustomCharts = parseChartAuto(text, enteredBpm).charts;
      }

      const val = styleSelect.value;
      const focusOverride: ChartFocusType | null | undefined = val
        ? (val as ChartFocusType)
        : styleDropdownChanged
          ? null
          : undefined;

      const resolved = await resolveOrGeneratePattern({
        rawAudioData,
        decodedBuffer,
        filename: audioFileName,
        fallbackTitle: title,
        fallbackArtist: artist,
        overrideBpm: userChangedBpm ? enteredBpm : undefined,
        offsetMs,
        focusOverride,
        customChartsOverride: parsedCustomCharts,
      });

      const existingMatch = existingByHash.get(resolved.fileHash);
      const id = existingMatch
        ? existingMatch.id
        : `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const palette = resolved.jacket ?? existingMatch?.jacket ?? {
        ...CUSTOM_PALETTES[Math.floor(Math.random() * CUSTOM_PALETTES.length)],
        motif: 'custom' as const,
      };
      const meta: SongMeta = {
        id,
        title,
        artist,
        bpm: resolved.bpm,
        durationMs: Math.round(decodedBuffer.duration * 1000),
        offsetMs: resolved.offsetMs,
        source: 'custom',
        fileHash: resolved.fileHash,
        chartVersion: CURRENT_CHART_VERSION,
        patternProfileId: resolved.profileId,
        focusType: resolved.focusType,
        arcType: resolved.arcType,
        arcConfidence: resolved.arcConfidence,
        structure: resolved.structure,
        jacket: palette,
        charts: resolved.charts,
      };

      const record: CustomSongRecord = {
        id,
        meta,
        audioData: rawAudioData,
        mimeType: audioMime,
        createdAt: Date.now(),
      };

      await saveCustomSong(record);
      close();
      onImported([
        {
          meta,
          buffer: decodedBuffer,
          replacedExistingId: existingMatch?.id,
        },
      ]);
    } catch (err) {
      setStatus((err as Error).message, true);
      saveBtn.disabled = false;
    }
  });

  const close = () => {
    if (batchRunning) return;
    backdrop.remove();
  };

  backdrop.querySelector('#close-import')?.addEventListener('click', close);
  backdrop.querySelector('#cancel-import')?.addEventListener('click', close);
  backdrop.querySelector('#cancel-batch')?.addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
