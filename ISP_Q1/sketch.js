// ============================================================================
// sketch.js — Application entry point (Exercise 1.1)
//
// This file coordinates the three supporting modules:
//   ui.js      — rendering of every interface component on the canvas
//   audio.js   — construction of the audio signal chain and effect processing
//   buttons.js — behaviour of the interactive controls
//
// It declares the state shared between the modules, initialises the audio
// graph within setup(), and forwards mouse and keyboard events to the
// relevant handlers. All four files are loaded as plain scripts in
// index.html, so they share the global scope provided by p5.js.
// ============================================================================

// ---- Interface style constants ---------------------------------------------
// A restrained palette was chosen so that the interface remains consistent
// across every panel, following the Apple Human Interface colour conventions.
const BG = '#E9EAEC'; // grey application background
const PANEL = '#FFFFFF'; // white component background
const PANEL_STROKE = '#D9DBDF'; // subtle border around each panel
const NAVY = '#1F3A5F'; // headings and accents
const BLUE_CIRCLE = '#2E5A88'; // parameter toggle circles
const TEXT_DARK = '#243141';
const TRACK = '#C9D3DE'; // slider track colour
const UI_RADIUS = 14; // corner radius (the name RADIUS is reserved by p5.js)
const FONT = 'Helvetica, Arial, sans-serif';

// Apple system colours used for the action buttons.
const APPLE_BLUE = '#007AFF';
const APPLE_RED = '#FF3B30';
const APPLE_GREEN = '#34C759';
const APPLE_ORANGE = '#FF9500';

// ---- Sound library and playback state ---------------------------------------
// Each library entry stores the file name, a cached waveform for display, and
// two independent players decoded from the same file: one for the unprocessed
// input signal and one that is routed through the effect chain.
let soundLibrary = [];
let selectedSoundIndex = -1; // entry highlighted in the library (target of Edit/Delete)
let loadedSoundIndex = -1; // entry currently loaded into the editor
let inputLoopEnabled = false; // loop state of the Spectrum In player
let outputLoopEnabled = false; // loop state of the Spectrum Out player

// Unified master output level in the range 0 to 1.
let masterVolumeLevel = 0.8;

// ---- Audio graph -------------------------------------------------------------
// The graph has two parallel paths that meet at the master gain stage:
//   input player  -> masterGainNode -> speakers            (dry signal)
//   output player -> effect chain -> masterGainNode -> speakers (processed)
let masterGainNode;

// ---- Effect parameters --------------------------------------------------------
// Every parameter defaults to zero so that no effect is applied initially.
// The dry/wet mix of each effect is therefore fully dry, while the output
// level defaults to one so the untouched signal still passes through audibly.
const defaultEffectParameters = {
  lowPassCutoff: 0, lowPassResonance: 0, lowPassDryWet: 0, lowPassOutputLevel: 1,
  reverbDuration: 0, reverbDecayRate: 0, reverbReverse: false, reverbDryWet: 0, reverbOutputLevel: 1,
  compressorAttack: 0, compressorKnee: 0, compressorRelease: 0, compressorRatio: 0,
  compressorThreshold: 0, compressorDryWet: 0, compressorOutputLevel: 1,
  distortionAmount: 0, distortionOversample: false, distortionDryWet: 0, distortionOutputLevel: 1,
};
let effectParameters = Object.assign({}, defaultEffectParameters);

// ---- Interaction state ---------------------------------------------------------
// The list of interactive regions is rebuilt on every frame, which guarantees
// that the clickable areas always correspond to what is currently drawn.
let interactiveRegions = [];
let draggedSlider = null; // slider currently being dragged, if any
let editedParameterKey = null; // parameter key of the number box being edited
let numberEntryBuffer = ''; // text typed into the edited number box
let audioFileInput; // hidden HTML file input used to import audio files
let pendingSlotIndex = -1; // library entry awaiting the chosen file

// Short status message drawn on the canvas (for example "Sound saved").
let statusMessage = '';
let statusMessageExpiry = 0;

// Recorder used to capture the processed output signal as a WAV file.
let outputRecorder;
let recordedSound = null;
let recordingInProgress = false;

// ===========================================================================
function setup() {
  createCanvas(1280, 760);
  textFont(FONT);

  // The master gain stage controls the final output level. Both the dry
  // input path and the processed output path are connected to it.
  masterGainNode = new p5.Gain();
  masterGainNode.connect(); // to the main audio output
  masterGainNode.amp(masterVolumeLevel);

  // Construct the effect chain; its final node connects into the master gain.
  setupSignalChain();

  // The recorder taps the master gain stage, so the recording contains
  // exactly what the listener hears, including the applied effects.
  outputRecorder = new p5.SoundRecorder();
  outputRecorder.setInput(masterGainNode);

  // Prepare six empty entries for the sound library.
  for (let i = 0; i < 6; i++) {
    soundLibrary.push({ name: '', peaks: null, inSound: null, outSound: null });
  }

  // A hidden file input performs the actual file selection; clicking an
  // empty library entry triggers it programmatically.
  audioFileInput = createFileInput(handleAudioFile);
  audioFileInput.hide();
}

function draw() {
  background(BG);
  interactiveRegions = []; // rebuilt each frame by the drawing functions
  drawSoundsLibrary(20, 20, 380, 720);
  drawSpectrum('Spectrum In', 420, 20, 400, true);
  drawSpectrum('Spectrum Out', 860, 20, 400, false);
  drawMasterVolume(420, 272, 840, 44);
  drawEffectsPanel(420, 330, 840, 410);
  drawStatusMessage();
}

// ===========================================================================
// Input handling
// The interface uses immediate-mode hit testing: each drawing helper records
// the rectangle it occupies, and the mouse handlers search that list.
// ===========================================================================
function findInteractiveRegion(mx, my) {
  for (let i = interactiveRegions.length - 1; i >= 0; i--) {
    const region = interactiveRegions[i];
    if (mx >= region.x && mx <= region.x + region.w &&
        my >= region.y && my <= region.y + region.h) {
      return region;
    }
  }
  return null;
}

function mousePressed() {
  userStartAudio(); // browsers require a user gesture before audio may start
  const hit = findInteractiveRegion(mouseX, mouseY);

  // Clicking anywhere outside the edited number box commits its value.
  if (!hit || hit.kind !== 'box') commitNumberEntry();

  if (!hit) { editedParameterKey = null; return; }

  switch (hit.kind) {
    case 'slot':
      // Clicking an entry selects it. Selecting a different sound unloads
      // the current one, so both spectra remain empty until Edit is pressed.
      selectedSoundIndex = hit.index;
      if (loadedSoundIndex >= 0 && loadedSoundIndex !== hit.index) {
        stopActivePlayback();
        loadedSoundIndex = -1;
        processedWaveformPeaks = null;
      }
      if (!soundLibrary[hit.index].inSound) openFilePickerForSlot(hit.index);
      break;
    case 'button':
    case 'icon':
      hit.onClick();
      break;
    case 'toggle':
      effectParameters[hit.key] = !effectParameters[hit.key];
      applyEffectParameters();
      break;
    case 'box':
      editedParameterKey = hit.key;
      numberEntryBuffer = String(effectParameters[hit.key]);
      break;
    case 'slider':
      draggedSlider = hit;
      updateDraggedSlider(hit);
      break;
  }
}

function mouseDragged() {
  if (draggedSlider) updateDraggedSlider(draggedSlider);
}

function mouseReleased() {
  // When a slider drag finishes, the effect parameters are applied once more
  // so the processed preview reflects the final value.
  if (draggedSlider) {
    draggedSlider = null;
    applyEffectParameters();
  }
}

function updateDraggedSlider(slider) {
  const value = constrain((mouseX - slider.trackX) / slider.trackW, 0, 1);
  slider.set(value);
}

// While a value is being typed, it is applied immediately whenever the
// current text parses as a number, so the audio updates as the user types.
function applyLiveNumberEntry() {
  if (editedParameterKey === null) return;
  const value = parseFloat(numberEntryBuffer);
  if (!isNaN(value)) {
    effectParameters[editedParameterKey] = value;
    applyEffectParameters();
  }
}

// Commit the value of the number box currently being edited.
function commitNumberEntry() {
  if (editedParameterKey !== null) {
    const value = parseFloat(numberEntryBuffer);
    if (!isNaN(value)) {
      effectParameters[editedParameterKey] = value;
      applyEffectParameters();
    }
  }
}

function keyPressed() {
  if (editedParameterKey === null) return;
  if (keyCode === BACKSPACE) {
    numberEntryBuffer = numberEntryBuffer.slice(0, -1);
    applyLiveNumberEntry();
    return false;
  }
  if (keyCode === ENTER) {
    commitNumberEntry();
    editedParameterKey = null;
    return false;
  }
  if (keyCode === ESCAPE) {
    editedParameterKey = null;
    return false;
  }
}

function keyTyped() {
  if (editedParameterKey === null) return;
  // Only digits, a decimal point and a minus sign are accepted.
  if ((key >= '0' && key <= '9') || key === '.' || key === '-') {
    numberEntryBuffer += key;
    applyLiveNumberEntry();
  }
  return false;
}
