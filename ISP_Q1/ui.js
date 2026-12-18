// ============================================================================
// ui.js — Interface rendering (Exercise 1.1)
//
// Every component of the interface is drawn procedurally on the canvas once
// per frame. Each interactive element additionally records the rectangle it
// occupies in the shared interactiveRegions list (declared in sketch.js),
// which guarantees that hit testing always matches the rendered layout.
// ============================================================================

// ---------------------------------------------------------------------------
// Pre-recorded Sounds Library panel
// ---------------------------------------------------------------------------
function drawSoundsLibrary(x, y, w, h) {
  drawPanel(x, y, w, h);

  fill(NAVY);
  textAlign(CENTER, TOP);
  textSize(20);
  textStyle(BOLD);
  text('Pre-recorded', x + w / 2, y + 22);
  text('Sounds Library', x + w / 2, y + 46);
  textStyle(NORMAL);

  // The six library entries are arranged in a two-by-three grid.
  const columns = 2, rows = 3;
  const pad = 24;
  const gridX = x + pad, gridY = y + 100;
  const cellW = (w - pad * 2 - 20) / columns;
  const cellH = 78;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const index = row * columns + col;
      const cellX = gridX + col * (cellW + 20);
      const cellY = gridY + row * (cellH + 18);
      drawSoundSlot(cellX, cellY, cellW, cellH, index);
    }
  }

  // Action buttons along the bottom of the panel.
  const buttonY = y + h - 66;
  const buttonW = (w - pad * 2 - 24) / 3;
  drawButton(gridX, buttonY, buttonW, 46, 'Edit', APPLE_BLUE, '#FFFFFF', false, editSelectedSound);
  drawButton(gridX + buttonW + 12, buttonY, buttonW, 46, 'Delete', APPLE_RED, '#FFFFFF', false, deleteSelectedSound);
  // The Record New button doubles as the stop button while recording.
  drawButton(gridX + (buttonW + 12) * 2, buttonY, buttonW, 46,
    recordingInProgress ? 'Stop Rec' : 'Record New',
    recordingInProgress ? APPLE_RED : APPLE_GREEN, '#FFFFFF', false, toggleRecording);
}

// A single library entry. Empty entries show a placeholder label ("Sound N");
// occupied entries show the file name. The selected entry is highlighted in
// blue, and the entry currently loaded into the editor carries a green dot.
function drawSoundSlot(x, y, w, h, index) {
  const isSelected = index === selectedSoundIndex;
  const isLoaded = index === loadedSoundIndex;
  stroke(isSelected ? APPLE_BLUE : PANEL_STROKE);
  strokeWeight(isSelected ? 2 : 1);
  fill(isSelected ? '#EAF2FF' : PANEL);
  rect(x, y, w, h, 10);
  noStroke();
  fill(TEXT_DARK);
  textAlign(CENTER, CENTER);
  textSize(14);
  const label = soundLibrary[index].name === '' ? 'Sound ' + (index + 1) : soundLibrary[index].name;
  text(truncateText(label, w - 24), x + w / 2, y + h / 2);
  if (isLoaded) {
    fill(APPLE_GREEN);
    circle(x + w - 14, y + 14, 9);
  }
  interactiveRegions.push({ x, y, w, h, kind: 'slot', index });
}

// ---------------------------------------------------------------------------
// Spectrum In and Spectrum Out panels
// Each panel contains a waveform display and its own set of transport
// controls, so the input and output signals can be auditioned independently.
// ---------------------------------------------------------------------------
function drawSpectrum(title, x, y, w, isInput) {
  const panelH = 176;
  drawPanel(x, y, w, panelH);

  fill(NAVY);
  textAlign(LEFT, TOP);
  textSize(16);
  textStyle(BOLD);
  text(title, x + 16, y + 12);
  textStyle(NORMAL);

  // Waveform display area; empty until a sound has been loaded in.
  drawWaveform(x + 16, y + 38, w - 32, 96, isInput);

  // The file name bar is shown inside the Spectrum In panel, but only while
  // a sound is actually loaded.
  if (isInput && loadedSoundIndex >= 0) {
    drawFileNameBar(x, y + panelH - 40, w, 28, soundLibrary[loadedSoundIndex].name);
  }

  // Transport buttons. Both panels place them on the same row so the two
  // sets are visually aligned; each set drives its own player.
  const transportY = y + panelH + 16;
  const channel = isInput ? 'in' : 'out';
  const playing = isChannelPlaying(channel);
  const looping = isInput ? inputLoopEnabled : outputLoopEnabled;
  const transportButtons = [
    ['playpause', () => togglePlay(channel), playing],
    ['stop', () => stopSound(channel), false],
    ['loop', () => toggleLoop(channel), looping],
    ['skip', () => skipToStart(channel), false],
  ];
  const buttonSize = 46, gap = 14;
  const rowWidth = transportButtons.length * buttonSize + (transportButtons.length - 1) * gap;
  let buttonX = x + (w - rowWidth) / 2;
  for (const [type, onClick, active] of transportButtons) {
    drawIconButton(buttonX, transportY, buttonSize, type, active, onClick);
    buttonX += buttonSize + gap;
  }
}

// ---------------------------------------------------------------------------
// Master Volume panel — a single slider controlling the final output level
// ---------------------------------------------------------------------------
function drawMasterVolume(x, y, w, h) {
  drawPanel(x, y, w, h);
  fill(NAVY);
  textAlign(LEFT, CENTER);
  textSize(16);
  textStyle(BOLD);
  text('Master Volume', x + 20, y + h / 2);
  textStyle(NORMAL);
  drawSlider(x + 200, y + h / 2, w - 240, () => masterVolumeLevel, setMasterVolume);
}

// ---------------------------------------------------------------------------
// Recording Effects Panel — four effect sub-panels plus the action buttons
// ---------------------------------------------------------------------------
function drawEffectsPanel(x, y, w, h) {
  drawPanel(x, y, w, h);
  fill(NAVY);
  textAlign(CENTER, TOP);
  textSize(17);
  textStyle(BOLD);
  text('Recording Effects Panel', x + w / 2, y + 14);
  textStyle(NORMAL);

  // The four effects are arranged in a two-by-two grid.
  const pad = 18;
  const cellW = (w - pad * 3) / 2;
  const cellH = 132;
  const gridX = x + pad, gridY = y + 52;

  drawLowPass(gridX, gridY, cellW, cellH);
  drawReverb(gridX + cellW + pad, gridY, cellW, cellH);
  drawCompressor(gridX, gridY + cellH + 16, cellW, cellH);
  drawWaveshaper(gridX + cellW + pad, gridY + cellH + 16, cellW, cellH);

  // Action buttons in the bottom-right corner of the panel.
  const buttonH = 42, buttonGap = 14, saveW = 120, clearW = 150;
  const buttonY = y + h - pad - buttonH;
  const saveX = x + w - pad - saveW;
  const clearX = saveX - buttonGap - clearW;
  drawButton(clearX, buttonY, clearW, buttonH, 'Clear filters', APPLE_ORANGE, '#FFFFFF', false, clearFilters);
  drawButton(saveX, buttonY, saveW, buttonH, 'Save', APPLE_BLUE, '#FFFFFF', false, saveEffectConfiguration);
}

// Shared frame and title for each of the four effect sub-panels.
function drawSubPanel(x, y, w, h, title) {
  fill('#F5F7FA');
  stroke(PANEL_STROKE);
  strokeWeight(1);
  rect(x, y, w, h, UI_RADIUS - 4);
  noStroke();
  fill(NAVY);
  textAlign(CENTER, TOP);
  textSize(14);
  textStyle(BOLD);
  text(title, x + w / 2, y + 8);
  textStyle(NORMAL);
}

function drawLowPass(x, y, w, h) {
  drawSubPanel(x, y, w, h, 'Low-pass filter effect');
  drawParam(x, y + 32, w, 'Cutoff frequency', 'number', 'lowPassCutoff', '20–20k Hz');
  drawParam(x, y + 56, w, 'Resonance', 'number', 'lowPassResonance', '0–1000');
  drawSliderRow(x, y + 84, w, 'DW', 'lowPassDryWet', '0–1');
  drawSliderRow(x, y + 106, w, 'OL', 'lowPassOutputLevel', '0–1');
}

function drawReverb(x, y, w, h) {
  drawSubPanel(x, y, w, h, 'Reverb filter effect');
  drawParam(x, y + 30, w, 'Reverb Duration', 'number', 'reverbDuration', '0–10 s');
  drawParam(x, y + 52, w, 'Decay Rate', 'number', 'reverbDecayRate', '0–100');
  drawParam(x, y + 74, w, 'Reverse', 'toggle', 'reverbReverse', 'on/off');
  drawSliderRow(x, y + 96, w, 'DW', 'reverbDryWet', '0–1');
  drawSliderRow(x, y + 116, w, 'OL', 'reverbOutputLevel', '0–1');
}

function drawCompressor(x, y, w, h) {
  drawSubPanel(x, y, w, h, 'Dynamic compressor');
  // The five parameters are split into two columns so that the DW and OL
  // sliders fit beneath them.
  const half = w / 2;
  drawParam(x, y + 38, half, 'Attack', 'number', 'compressorAttack', '0–1 s');
  drawParam(x, y + 60, half, 'Knee', 'number', 'compressorKnee', '0–40 dB');
  drawParam(x, y + 82, half, 'Release', 'number', 'compressorRelease', '0–1 s');
  drawParam(x + half, y + 38, half, 'Ratio', 'number', 'compressorRatio', '1–20');
  drawParam(x + half, y + 60, half, 'Threshold', 'number', 'compressorThreshold', '-100–0 dB');
  drawSliderRow(x, y + 100, w, 'DW', 'compressorDryWet', '0–1');
  drawSliderRow(x, y + 120, w, 'OL', 'compressorOutputLevel', '0–1');
}

function drawWaveshaper(x, y, w, h) {
  drawSubPanel(x, y, w, h, 'Waveshaper distortion');
  drawParam(x, y + 34, w, 'Distortion Amount', 'number', 'distortionAmount', '0–100');
  drawParam(x, y + 58, w, 'Oversample', 'toggle', 'distortionOversample', 'on/off');
  drawSliderRow(x, y + 84, w, 'DW', 'distortionDryWet', '0–1');
  drawSliderRow(x, y + 106, w, 'OL', 'distortionOutputLevel', '0–1');
}

// ---------------------------------------------------------------------------
// Reusable drawing helpers
// ---------------------------------------------------------------------------

// Shorten a string with an ellipsis so that it fits within the given pixel
// width, measured at the current text size.
function truncateText(str, maxWidth) {
  if (textWidth(str) <= maxWidth) return str;
  while (str.length > 1 && textWidth(str + '…') > maxWidth) str = str.slice(0, -1);
  return str + '…';
}

// A white rounded panel with a subtle border, used for every component.
function drawPanel(x, y, w, h) {
  stroke(PANEL_STROKE);
  strokeWeight(1);
  fill(PANEL);
  rect(x, y, w, h, UI_RADIUS);
  noStroke();
}

// A rounded push button that invokes onClick when pressed.
function drawButton(x, y, w, h, label, buttonColour, labelColour, outlined, onClick) {
  if (outlined) {
    stroke(PANEL_STROKE);
    strokeWeight(1);
  } else {
    noStroke();
  }
  fill(buttonColour);
  rect(x, y, w, h, 10);
  noStroke();
  fill(labelColour);
  textAlign(CENTER, CENTER);
  textSize(14);
  text(label, x + w / 2, y + h / 2);
  if (onClick) interactiveRegions.push({ x, y, w, h, kind: 'button', onClick });
}

// Bar displaying the name of the audio file currently loaded in the editor.
function drawFileNameBar(x, y, w, h, name) {
  fill('#F0F3F7');
  stroke(PANEL_STROKE);
  strokeWeight(1);
  rect(x + 16, y, w - 32, h, 8);
  noStroke();
  fill(TEXT_DARK);
  textAlign(LEFT, CENTER);
  textSize(13);
  text('♪  ' + truncateText(name, w - 60), x + 28, y + h / 2);
}

// Horizontal slider. The current value is obtained through readValue and
// changes are written back through writeValue, both in the range 0 to 1.
function drawSlider(x, y, w, readValue, writeValue) {
  const value = constrain(readValue(), 0, 1);
  stroke(TRACK);
  strokeWeight(6);
  line(x, y, x + w, y);
  noStroke();
  const handleX = x + w * value;
  fill('#FFFFFF');
  stroke('#9AA7B5');
  strokeWeight(1.5);
  rectMode(CENTER);
  rect(handleX, y, 12, 22, 4);
  rectMode(CORNER);
  noStroke();
  // The whole track is registered as a draggable region.
  interactiveRegions.push({ x, y: y - 12, w, h: 24, kind: 'slider', trackX: x, trackW: w, set: writeValue });
}

// A labelled parameter row inside an effect sub-panel. The label is followed
// by its valid range in smaller grey text, and the control (an editable
// number box or a toggle circle) is aligned to the right-hand edge.
function drawParam(x, y, w, label, type, key, range) {
  fill(TEXT_DARK);
  textAlign(LEFT, CENTER);
  textSize(12);
  text(label, x + 14, y);
  const labelWidth = textWidth(label);
  fill('#9AA7B5');
  textSize(9);
  text('(' + range + ')', x + 14 + labelWidth + 6, y + 1);

  if (type === 'number') {
    const boxW = 52, boxH = 20, boxX = x + w - 14 - boxW;
    const editing = editedParameterKey === key;
    fill('#FFFFFF');
    stroke(editing ? APPLE_BLUE : '#9AA7B5');
    strokeWeight(editing ? 2 : 1);
    rect(boxX, y - boxH / 2, boxW, boxH, 5);
    noStroke();
    fill(TEXT_DARK);
    textAlign(CENTER, CENTER);
    textSize(12);
    text(editing ? numberEntryBuffer + '|' : String(effectParameters[key]), boxX + boxW / 2, y);
    interactiveRegions.push({ x: boxX, y: y - boxH / 2, w: boxW, h: boxH, kind: 'box', key });
  } else {
    // Toggle circle for genuine on/off options such as Reverse.
    const centreX = x + w - 14 - 7;
    fill(effectParameters[key] ? BLUE_CIRCLE : '#FFFFFF');
    stroke(BLUE_CIRCLE);
    strokeWeight(1.5);
    circle(centreX, y, 13);
    noStroke();
    interactiveRegions.push({ x: centreX - 8, y: y - 10, w: 20, h: 20, kind: 'toggle', key });
  }
}

// A dry/wet or output-level slider row: label and range on the left, with the
// slider occupying the remaining width of the sub-panel.
function drawSliderRow(x, y, w, label, key, range) {
  fill(TEXT_DARK);
  textAlign(LEFT, CENTER);
  textSize(12);
  text(label, x + 14, y);
  const labelWidth = textWidth(label);
  fill('#9AA7B5');
  textSize(9);
  text('(' + range + ')', x + 14 + labelWidth + 6, y + 1);
  const sliderX = x + 90;
  drawSlider(sliderX, y, x + w - 14 - sliderX, () => effectParameters[key], (value) => {
    effectParameters[key] = value;
    applyEffectParameters();
  });
}

// Temporary status message (for example "Sound saved") displayed as a small
// pill at the bottom of the canvas.
function drawStatusMessage() {
  if (!statusMessage || millis() > statusMessageExpiry) return;
  textSize(13);
  const pillW = textWidth(statusMessage) + 36;
  const pillX = width / 2 - pillW / 2, pillY = height - 46;
  noStroke();
  fill('rgba(36,49,65,0.92)');
  rect(pillX, pillY, pillW, 32, 16);
  fill('#FFFFFF');
  textAlign(CENTER, CENTER);
  text(statusMessage, pillX + pillW / 2, pillY + 16);
}

// Transport button drawn with an icon glyph rather than a text label. The
// active flag switches the play/pause glyph and highlights the loop button.
function drawIconButton(x, y, size, type, active, onClick) {
  const highlighted = type === 'loop' && active;
  fill(highlighted ? APPLE_BLUE : NAVY);
  rect(x, y, size, size, 10);
  const cx = x + size / 2, cy = y + size / 2;
  fill('#FFFFFF');
  stroke('#FFFFFF');
  switch (type) {
    case 'playpause':
      noStroke();
      if (active) { // playing, so the pause glyph is shown
        rect(cx - 7, cy - 8, 5, 16);
        rect(cx + 2, cy - 8, 5, 16);
      } else { // stopped or paused, so the play glyph is shown
        triangle(cx - 6, cy - 8, cx - 6, cy + 8, cx + 8, cy);
      }
      break;
    case 'stop':
      noStroke();
      rect(cx - 7, cy - 7, 14, 14, 2);
      break;
    case 'loop':
      noFill();
      strokeWeight(2.5);
      arc(cx, cy, 18, 18, -HALF_PI, PI);
      noStroke();
      fill('#FFFFFF');
      triangle(cx - 2, cy - 11, cx - 8, cy - 8, cx - 2, cy - 5);
      break;
    case 'skip': // skip back to the start of the sound
      noStroke();
      rect(cx - 10, cy - 7, 3, 14);
      triangle(cx + 8, cy - 7, cx + 8, cy + 7, cx - 3, cy);
      break;
  }
  noStroke();
  interactiveRegions.push({ x, y, w: size, h: size, kind: 'icon', onClick });
}

// Waveform display. The Spectrum In panel shows the cached waveform of the
// unprocessed signal, while Spectrum Out shows the offline-rendered preview
// of the processed signal; both remain static, and only the red playback
// marker moves while a player is running.
function drawWaveform(x, y, w, h, isInput) {
  fill('#F7F9FB');
  stroke(PANEL_STROKE);
  strokeWeight(1);
  rect(x, y, w, h, 8);
  noStroke();

  const entry = loadedSoundIndex >= 0 ? soundLibrary[loadedSoundIndex] : null;
  const player = entry ? (isInput ? entry.inSound : entry.outSound) : null;
  if (!player || !entry || !entry.peaks) {
    fill('#AAB2BD');
    textAlign(CENTER, CENTER);
    textSize(12);
    text('No audio loaded', x + w / 2, y + h / 2);
    return;
  }

  const midY = y + h / 2;
  // Fall back to the input peaks until the first offline render completes.
  const peaks = isInput ? entry.peaks : (processedWaveformPeaks || entry.peaks);

  stroke(isInput ? BLUE_CIRCLE : APPLE_GREEN);
  strokeWeight(1);
  noFill();
  beginShape();
  for (let i = 0; i < peaks.length; i++) {
    const px = x + (i / (peaks.length - 1)) * w;
    const py = midY - peaks[i] * (h * 0.45) * masterVolumeLevel;
    vertex(px, constrain(py, y + 2, y + h - 2));
  }
  endShape();
  noStroke();

  // Playback position marker.
  if (player.isPlaying() && player.duration() > 0) {
    const progress = player.currentTime() / player.duration();
    stroke(APPLE_RED);
    strokeWeight(1.5);
    line(x + progress * w, y + 4, x + progress * w, y + h - 4);
    noStroke();
  }
}
