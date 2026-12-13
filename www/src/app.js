import { initAds, maybeShowInterstitialAfterDownload } from './ads.js';
import { buildZip, cleanImageBytes } from './cleaner.js';

initAds();

const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('file-input');
const browseBtn = document.getElementById('browse-btn');
const statusBanner = document.getElementById('status-banner');
const resultsSection = document.getElementById('results-section');
const summaryStats = document.getElementById('summary-stats');
const fileListEl = document.getElementById('file-list');
const downloadZipBtn = document.getElementById('download-zip-btn');
const clearAllBtn = document.getElementById('clear-all-btn');

const MIME_BY_FORMAT = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

const processedItems = [];

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function showStatus(message, type = 'success') {
  statusBanner.textContent = message;
  statusBanner.className = `status-banner ${type}`;
  statusBanner.classList.remove('hidden');
}

function hideStatus() {
  statusBanner.classList.add('hidden');
}

function makeOutputName(originalName, format) {
  const safeBase = originalName.replace(/[\\/:*?"<>|]/g, '_');
  const dotIdx = safeBase.lastIndexOf('.');
  const stem = dotIdx > 0 ? safeBase.slice(0, dotIdx) : safeBase;
  const ext = dotIdx > 0 ? safeBase.slice(dotIdx) : `.${format}`;
  return `clean_${stem}${ext}`;
}

function triggerDownload(blob, filename) {
  if (window.AndroidDownloader && typeof window.AndroidDownloader.saveBase64File === 'function') {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      try {
        const savedPath = window.AndroidDownloader.saveBase64File(
          base64,
          filename,
          blob.type || 'application/octet-stream'
        );
        showStatus(`Saved to ${savedPath}`, 'success');
        maybeShowInterstitialAfterDownload();
      } catch (err) {
        showStatus(
          `Save failed: ${err instanceof Error ? err.message : String(err)}`,
          'error'
        );
      }
    };
    reader.onerror = () => showStatus('Failed to prepare file for saving.', 'error');
    reader.readAsDataURL(blob);
    return;
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function createBadge(text, className) {
  const span = document.createElement('span');
  span.className = `badge ${className}`;
  span.textContent = text;
  return span;
}

function renderList() {
  fileListEl.replaceChildren();

  if (processedItems.length === 0) {
    resultsSection.classList.add('hidden');
    return;
  }

  resultsSection.classList.remove('hidden');

  const okItems = processedItems.filter((item) => !item.error);
  const totalRemoved = okItems.reduce((sum, item) => sum + item.bytesRemoved, 0);
  const totalTags = okItems.reduce((sum, item) => sum + item.removedItems.length, 0);

  summaryStats.replaceChildren();
  const strongCount = document.createElement('strong');
  strongCount.textContent = `${okItems.length}`;
  summaryStats.append(strongCount, ` image${okItems.length === 1 ? '' : 's'} cleaned • `);
  const strongTags = document.createElement('strong');
  strongTags.textContent = `${totalTags}`;
  summaryStats.append(strongTags, ` metadata block${totalTags === 1 ? '' : 's'} stripped (`);
  const strongBytes = document.createElement('strong');
  strongBytes.textContent = formatBytes(totalRemoved);
  summaryStats.append(strongBytes, ` saved)`);

  if (okItems.length >= 2) {
    downloadZipBtn.classList.remove('hidden');
  } else {
    downloadZipBtn.classList.add('hidden');
  }

  for (const item of processedItems) {
    const card = document.createElement('article');
    card.className = 'file-card';

    const thumb = document.createElement('img');
    thumb.className = 'file-thumb';
    thumb.alt = item.originalName;
    if (item.previewUrl) {
      thumb.src = item.previewUrl;
    }
    card.appendChild(thumb);

    const body = document.createElement('div');
    body.className = 'file-body';

    const top = document.createElement('div');
    top.className = 'file-top';

    const info = document.createElement('div');
    const nameEl = document.createElement('div');
    nameEl.className = 'file-name';
    nameEl.textContent = item.originalName;
    info.appendChild(nameEl);

    const metaRow = document.createElement('div');
    metaRow.className = 'file-meta-row';

    if (item.error) {
      metaRow.appendChild(createBadge('Error', 'badge-error'));
      const errSpan = document.createElement('span');
      errSpan.textContent = item.error;
      metaRow.appendChild(errSpan);
      info.appendChild(metaRow);
      top.appendChild(info);
      body.appendChild(top);
      card.appendChild(body);
      fileListEl.appendChild(card);
      continue;
    }

    metaRow.appendChild(createBadge(item.format, 'badge-format'));

    if (item.removedItems.length > 0) {
      metaRow.appendChild(
        createBadge(`${item.removedItems.length} stripped`, 'badge-clean')
      );
      const hasAi = item.removedItems.some((r) => r.category === 'ai');
      const hasExif = item.removedItems.some((r) => r.category === 'exif');
      if (hasAi) metaRow.appendChild(createBadge('AI / C2PA Removed', 'badge-ai'));
      if (hasExif) metaRow.appendChild(createBadge('EXIF Removed', 'badge-exif'));
    } else {
      metaRow.appendChild(createBadge('Already Clean', 'badge-none'));
    }

    const sizeSpan = document.createElement('span');
    sizeSpan.textContent = `${formatBytes(item.originalSize)} → ${formatBytes(item.cleanedSize)} (-${formatBytes(item.bytesRemoved)})`;
    metaRow.appendChild(sizeSpan);

    info.appendChild(metaRow);
    top.appendChild(info);

    const actions = document.createElement('div');
    actions.className = 'file-actions';

    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'btn btn-secondary btn-sm';
    dlBtn.textContent = 'Download';
    dlBtn.addEventListener('click', () => {
      triggerDownload(item.cleanedBlob, item.outputName);
    });
    actions.appendChild(dlBtn);
    top.appendChild(actions);

    body.appendChild(top);

    const keptNote = document.createElement('div');
    keptNote.className = 'kept-note';
    keptNote.textContent = `0% Quality Loss • ${item.keptSummary}`;
    body.appendChild(keptNote);

    if (item.removedItems.length > 0) {
      const details = document.createElement('details');
      details.className = 'removed-details';

      const summary = document.createElement('summary');
      summary.textContent = `View ${item.removedItems.length} removed metadata item${item.removedItems.length === 1 ? '' : 's'}`;
      details.appendChild(summary);

      const list = document.createElement('ul');
      list.className = 'removed-list';

      for (const rem of item.removedItems) {
        const li = document.createElement('li');
        li.className = 'removed-item';

        const head = document.createElement('div');
        head.className = 'removed-item-head';
        const labelSpan = document.createElement('span');
        labelSpan.textContent = rem.label;
        const byteSpan = document.createElement('span');
        byteSpan.textContent = formatBytes(rem.bytes);
        head.append(labelSpan, byteSpan);
        li.appendChild(head);

        if (rem.preview) {
          const prev = document.createElement('div');
          prev.className = 'removed-item-preview';
          prev.textContent = rem.preview;
          li.appendChild(prev);
        }

        list.appendChild(li);
      }

      details.appendChild(list);
      body.appendChild(details);
    }

    card.appendChild(body);
    fileListEl.appendChild(card);
  }
}

async function handleFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  hideStatus();
  let successCount = 0;
  let errorCount = 0;

  for (const file of files) {
    try {
      const buffer = await file.arrayBuffer();
      const inputBytes = new Uint8Array(buffer);
      const res = await cleanImageBytes(inputBytes);
      const mime = MIME_BY_FORMAT[res.format] || 'application/octet-stream';
      const cleanedBlob = new Blob([res.cleanedBytes], { type: mime });
      const previewUrl = URL.createObjectURL(cleanedBlob);

      processedItems.unshift({
        originalName: file.name || `image.${res.format}`,
        outputName: makeOutputName(file.name || `image.${res.format}`, res.format),
        previewUrl,
        cleanedBlob,
        ...res,
      });
      successCount++;
    } catch (err) {
      processedItems.unshift({
        originalName: file.name || 'unknown-file',
        error: err instanceof Error ? err.message : 'Failed to process image.',
      });
      errorCount++;
    }
  }

  renderList();

  if (errorCount > 0 && successCount === 0) {
    showStatus(`Could not process ${errorCount} file(s). Only valid PNG, JPEG, and WebP images are supported.`, 'error');
  } else if (errorCount > 0) {
    showStatus(`Cleaned ${successCount} image(s); ${errorCount} file(s) failed.`, 'error');
  } else {
    showStatus(`Successfully cleaned ${successCount} image${successCount === 1 ? '' : 's'} with 0% quality loss.`, 'success');
  }
}

// Events
fileInput.addEventListener('click', (e) => {
  e.stopPropagation();
});

browseBtn.addEventListener('click', (e) => {
  // Native <label for="file-input"> opens the picker; stop bubbling to dropzone.
  e.stopPropagation();
});

dropzone.addEventListener('click', (e) => {
  if (e.target === browseBtn || browseBtn.contains(e.target)) return;
  fileInput.click();
});

dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});

fileInput.addEventListener('change', async (e) => {
  const selected = Array.from(e.target.files || []);
  fileInput.value = '';
  if (selected.length > 0) {
    await handleFiles(selected);
  }
});

window.addEventListener('error', (e) => {
  if (e.message) showStatus(`Error: ${e.message}`, 'error');
});

window.addEventListener('unhandledrejection', (e) => {
  const msg = e.reason instanceof Error ? e.reason.message : String(e.reason || 'Unknown error');
  showStatus(`Error: ${msg}`, 'error');
});

dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('drag-over');
});

dropzone.addEventListener('dragleave', () => {
  dropzone.classList.remove('drag-over');
});

dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('drag-over');
  if (e.dataTransfer?.files) {
    handleFiles(e.dataTransfer.files);
  }
});

document.addEventListener('paste', (e) => {
  const items = e.clipboardData?.files;
  if (items && items.length > 0) {
    handleFiles(items);
  }
});

downloadZipBtn.addEventListener('click', () => {
  const okItems = processedItems.filter((item) => !item.error);
  if (okItems.length === 0) return;

  const usedNames = new Map();
  const entries = okItems.map((item) => {
    let name = item.outputName;
    const count = usedNames.get(name) || 0;
    usedNames.set(name, count + 1);
    if (count > 0) {
      const dot = name.lastIndexOf('.');
      name = dot > 0 ? `${name.slice(0, dot)}_${count}${name.slice(dot)}` : `${name}_${count}`;
    }
    return { name, data: item.cleanedBytes };
  });

  const zipBytes = buildZip(entries);
  const zipBlob = new Blob([zipBytes], { type: 'application/zip' });
  triggerDownload(zipBlob, 'cleaned-images.zip');
  showStatus(`Downloaded ZIP with ${entries.length} cleaned images.`, 'success');
});

clearAllBtn.addEventListener('click', () => {
  for (const item of processedItems) {
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
  }
  processedItems.length = 0;
  hideStatus();
  renderList();
});
