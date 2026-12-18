// ============================================================================
// ISP Q2a — INTERACTIVE MUSIC VISUALISER  (p5.js + p5.speech + Meyda)
// ----------------------------------------------------------------------------
// A local DJ has sent three sounds (assets/Ex2_sound1..3.wav). Meyda extracts
// audio features from the sound that is playing, and each feature drives one
// visual variable of the on-screen rectangle:
//
//   Spectral Flux      -> rectangle SIZE          (pops on each transient,
//                                                  shrinks back between events)
//   Spectral Centroid  -> rectangle FILL COLOUR   (low/dark centroid = navy,
//                                                  high/bright centroid = yellow)
//   RMS                -> rectangle FILL OPACITY  (loud = opaque, quiet = faded)
//
// Interaction: the GUI buttons select, play and stop the sounds (including
// Kalte_Ohren_(_Remix_).mp3). VOICE COMMANDS (p5.speech, task 2.3) control
// the look of the visualisation:
//   a. "black" / "white" / "red" / "blue" / "green"      -> background colour
//   b. "square" / "triangle" / "circle" / "pentagon"     -> shape of the figure
// ============================================================================

// ---- sounds and per-sound feature calibration ------------------------------
// min/max ranges come from offline analysis of the clips; values outside the
// range are constrained. Tweak per sound if a clip uses the scale differently.
var soundConfigs = [
  {
    label: 'Sound 1',
    file: 'assets/Ex2_sound1.wav',
    centroidHzRange: [400, 3200], // ~467 Hz (dark) .. ~3066 Hz (bright)
    rmsRange: [0.01, 0.09]      // ~0.016 (quiet) .. ~0.089 (loud)
  },
  {
    label: 'Sound 2',
    file: 'assets/Ex2_sound2.wav',
    centroidHzRange: [400, 3200],
    rmsRange: [0.01, 0.09]
  },
  {
    label: 'Sound 3',
    file: 'assets/Ex2_sound3.wav',
    centroidHzRange: [400, 3200],
    rmsRange: [0.01, 0.09]
  },
  {
    label: 'Remix',
    file: 'assets/Kalte_Ohren_(_Remix_).mp3',
    centroidHzRange: [400, 3200],
    rmsRange: [0.01, 0.09]
  }
];

var sounds = [];        // p5.SoundFile objects, same order as soundConfigs
var currentIndex = 0;   // which sound is selected

// ---- Meyda ------------------------------------------------------------------
var BUFFER_SIZE = 512;  // analysis window (samples); power of 2 for the FFT
var analyzer = null;    // MeydaAnalyzer instance
var features = null;    // latest frame of features from the analyzer callback

// Spectral flux is computed here in the sketch as the rectified difference
// between successive Meyda amplitude spectra (the standard onset-detection
// definition)
var prevSpectrum = null;
var fluxMax = 1e-6;     // running maximum, used to self-calibrate the flux

// ---- visual state (smoothed between frames) ---------------------------------
var rectSize = 90;      // driven by spectral flux (pop + decay)
var centroidHz = 400;   // smoothed spectral centroid, in Hz
var rmsSmooth = 0;      // smoothed RMS

var SIZE_MIN = 90;      // rectangle size between events
var SIZE_MAX = 320;     // rectangle size at the strongest transient
var SIZE_DECAY = 0.92;  // shrink factor per frame after a pop

// ---- task 2.3: voice-controlled background colour and figure shape ----------
var bgColor;                // p5.Color, changed by the colour commands
var shapeName = 'square';   // changed by the shape commands
var VOICE_COLOURS = {       // command word -> background RGB
  black: [0, 0, 0],
  white: [255, 255, 255],
  red:   [210, 45, 45],
  blue:  [40, 70, 210],
  green: [40, 170, 80]
};
var VOICE_SHAPES = ['square', 'triangle', 'circle', 'pentagon'];

// ---- p5.speech ---------------------------------------------------------------
var speechRec;          // p5.SpeechRec — voice commands (Chrome only)
var listening = false;
var lastHeard = '';     // last recognised phrase, shown on screen
var voiceStatus = '';   // recogniser state / error, shown on screen

// ---- GUI ---------------------------------------------------------------------
var soundButtons = [];
var playButton, stopButton, voiceButton;

function preload() {
  soundFormats('wav', 'mp3');
  for (var i = 0; i < soundConfigs.length; i++) {
    sounds[i] = loadSound(soundConfigs[i].file);
  }
}

function setup() {
  createCanvas(900, 560);
  rectMode(CENTER);
  bgColor = color(85, 197, 240); // light blue stage, as in the assignment example

  // NOTE: the Meyda analyzer is created lazily in ensureAnalyzer() on the
  // first play. If it is created here in setup(), while the AudioContext is
  // still suspended (browsers suspend audio until a user gesture), Chrome
  // never drives its ScriptProcessorNode and no features ever arrive.

  // speech recognition (voice commands)
  speechRec = new p5.SpeechRec('en-US', gotSpeechCommand);
  speechRec.continuous = true;
  speechRec.interimResults = false;

  // Even in continuous mode, Chrome's recogniser stops itself after each
  // phrase or a stretch of silence. Restart it whenever it ends while the
  // mic is still meant to be on, so listening is truly continuous.
  speechRec.onEnd = function () {
    if (listening) {
      setTimeout(function () {
        try { speechRec.start(); } catch (e) { /* already restarted */ }
      }, 100);
    }
  };
  // Surface recogniser problems (e.g. microphone access blocked) on screen.
  speechRec.onError = function (e) {
    voiceStatus = 'mic error: ' + ((e && e.error) || 'unknown');
  };
  speechRec.onStart = function () {
    voiceStatus = 'listening…';
  };

  gui_configuration();
}

// ============================================================================
// DRAW — one figure whose size / colour / opacity follow the features
// (its shape and the background colour are voice-controlled, task 2.3)
// ============================================================================
function draw() {
  background(bgColor);

  updateVisualState();

  // fill colour: dark navy (low centroid) -> bright yellow (high centroid)
  var cfg = soundConfigs[currentIndex];
  var tColour = constrain(
    map(centroidHz, cfg.centroidHzRange[0], cfg.centroidHzRange[1], 0, 1),
    0, 1);
  var fillCol = lerpColor(color(15, 25, 110), color(255, 235, 80), tColour);

  // fill opacity: quiet -> transparent, loud -> opaque
  var alpha = constrain(
    map(rmsSmooth, cfg.rmsRange[0], cfg.rmsRange[1], 20, 255),
    20, 255);

  stroke(30, 60, 90);
  strokeWeight(2);
  fill(red(fillCol), green(fillCol), blue(fillCol), alpha);
  drawShape(width / 2, height / 2, rectSize, shapeName);

  drawHUD();
}

// draws the voice-selected figure centred on (x, y), sized to fit a
// size x size bounding box (task 2.3b)
function drawShape(x, y, size, name) {
  if (name === 'square') {
    rect(x, y, size, size);
  } else if (name === 'circle') {
    ellipse(x, y, size, size);
  } else { // triangle and pentagon as regular polygons, first vertex up
    var sides = (name === 'triangle') ? 3 : 5;
    var radius = size / 2;
    beginShape();
    for (var i = 0; i < sides; i++) {
      var angle = -HALF_PI + (TWO_PI * i) / sides;
      vertex(x + radius * cos(angle), y + radius * sin(angle));
    }
    endShape(CLOSE);
  }
}

// rectified spectral difference between successive amplitude spectra:
// sum of the per-bin increases in energy, normalised by the loudest flux
// seen so far, so every clip self-calibrates to a 0..1 scale
function computeSpectralFlux(spectrum) {
  if (!spectrum) return 0;
  var flux = 0;
  if (prevSpectrum) {
    for (var i = 0; i < spectrum.length; i++) {
      var d = spectrum[i] - prevSpectrum[i];
      if (d > 0) flux += d;
    }
  } else {
    prevSpectrum = new Float32Array(spectrum.length);
  }
  prevSpectrum.set(spectrum);
  fluxMax = Math.max(fluxMax * 0.999, flux);
  return flux / fluxMax;
}

// pop-and-decay for flux, exponential smoothing for centroid and RMS
function updateVisualState() {
  if (features) {
    var cfg = soundConfigs[currentIndex];

    // Meyda returns the centroid in FFT bins; convert to Hz
    var hz = (features.spectralCentroid || 0) *
             getAudioContext().sampleRate / BUFFER_SIZE;
    if (hz > 0) centroidHz = lerp(centroidHz, hz, 0.2);

    rmsSmooth = lerp(rmsSmooth, features.rms || 0, 0.3);

    // size jumps instantly on a flux spike, then decays back down
    // (flux is already normalised 0..1 by computeSpectralFlux)
    var target = constrain(
      map(features.spectralFlux || 0, 0, 1, SIZE_MIN, SIZE_MAX),
      SIZE_MIN, SIZE_MAX);
    rectSize = max(target, SIZE_MIN + (rectSize - SIZE_MIN) * SIZE_DECAY);
  } else {
    rectSize = SIZE_MIN + (rectSize - SIZE_MIN) * SIZE_DECAY;
  }
}

// on-screen readout of the live feature values (also useful evidence
// for the report) and the last voice command heard
function drawHUD() {
  // keep the text legible on any voice-selected background colour
  var darkBg = (red(bgColor) * 0.299 + green(bgColor) * 0.587 +
                blue(bgColor) * 0.114) < 110;
  var hudCol = darkBg ? color(235) : color(0, 40, 70);

  noStroke();
  fill(hudCol);
  textSize(13);
  textAlign(LEFT, TOP);

  var cfg = soundConfigs[currentIndex];
  var playing = sounds[currentIndex].isPlaying();
  text(cfg.label + (playing ? '  —  playing' : '  —  stopped') +
       '   |   shape: ' + shapeName, 20, 60);

  if (features) {
    text('spectral flux (0-1): ' + nf(features.spectralFlux || 0, 1, 3) +
         '   -> size ' + Math.round(rectSize) + ' px', 20, 82);
    text('spectral centroid:  ' + Math.round(centroidHz) +
         ' Hz  -> fill colour (navy -> yellow)', 20, 100);
    text('rms:                ' + nf(rmsSmooth, 1, 3) +
         '   -> fill opacity', 20, 118);
  }

  textAlign(RIGHT, TOP);
  if (listening) {
    fill(darkBg ? color(255, 120, 120) : color(170, 30, 30));
    text('● voice control ON — say a colour (black / white / red / blue / green)',
         width - 20, 60);
    text('or a shape (square / triangle / circle / pentagon)', width - 20, 78);
    fill(hudCol);
    if (voiceStatus !== '') text(voiceStatus, width - 20, 100);
    if (lastHeard !== '') text('heard: "' + lastHeard + '"', width - 20, 118);
  } else {
    text('voice control off', width - 20, 60);
  }
}

// ============================================================================
// PLAYBACK CONTROL — shared by the GUI buttons and the voice commands
// ============================================================================
// creates the Meyda analyzer once the AudioContext is running (see the
// note in setup); listens to the selected sound's output node (a Web Audio
// GainNode), so the analysed signal is exactly what the listener hears
function ensureAnalyzer() {
  if (analyzer) return;
  var ctx = getAudioContext();
  if (ctx.state !== 'running') { // try again as soon as the context resumes
    ctx.resume().then(ensureAnalyzer);
    return;
  }
  analyzer = Meyda.createMeydaAnalyzer({
    audioContext: ctx,
    source: sounds[currentIndex].output,
    bufferSize: BUFFER_SIZE,
    featureExtractors: ['rms', 'spectralCentroid', 'amplitudeSpectrum'],
    callback: function (frame) {
      frame.spectralFlux = computeSpectralFlux(frame.amplitudeSpectrum);
      features = frame;
    }
  });
  analyzer.start();
}

function selectSound(index) {
  if (index === currentIndex) return;
  var wasPlaying = sounds[currentIndex].isPlaying();
  sounds[currentIndex].stop();

  currentIndex = index;
  if (analyzer) analyzer.setSource(sounds[currentIndex].output); // re-point Meyda
  prevSpectrum = null; // avoid a spurious flux spike on the switch
  highlightSelectedButton();
  if (wasPlaying) playCurrent();
}

function playCurrent() {
  userStartAudio(); // browsers unlock audio only after a user gesture
  ensureAnalyzer();
  if (!sounds[currentIndex].isPlaying()) sounds[currentIndex].play();
}

function stopCurrent() {
  sounds[currentIndex].stop();
}

// ============================================================================
// VOICE COMMANDS (p5.speech) — "sound one/two/three", "play", "stop"
// ============================================================================
function toggleVoiceControl() {
  if (!listening) {
    listening = true;
    voiceStatus = 'starting…';
    speechRec.start();
    voiceButton.html('🎙 voice control: on');
  } else {
    listening = false; // cleared first, so onEnd does not restart the mic
    voiceStatus = '';
    speechRec.stop();
    voiceButton.html('🎙 voice control: off');
  }
}

function gotSpeechCommand() {
  if (!speechRec.resultValue) return;
  handleCommand(speechRec.resultString.toLowerCase());
}

// interprets one recognised phrase; kept separate from the recogniser
// callback so every command can also be exercised programmatically
function handleCommand(said) {
  lastHeard = said;

  // ---- task 2.3a: background colour --------------------------------------
  for (var colourName in VOICE_COLOURS) {
    if (said.indexOf(colourName) !== -1) {
      var rgb = VOICE_COLOURS[colourName];
      bgColor = color(rgb[0], rgb[1], rgb[2]);
      break;
    }
  }

  // ---- task 2.3b: figure shape --------------------------------------------
  for (var i = 0; i < VOICE_SHAPES.length; i++) {
    if (said.indexOf(VOICE_SHAPES[i]) !== -1) {
      shapeName = VOICE_SHAPES[i];
      break;
    }
  }
}

// ============================================================================
// GUI
// ============================================================================
function gui_configuration() {
  for (var i = 0; i < soundConfigs.length; i++) {
    (function (index) {
      var b = createButton(soundConfigs[index].label);
      b.position(20 + index * 90, 20);
      b.mousePressed(function () {
        selectSound(index);
      });
      soundButtons[index] = b;
    })(i);
  }

  playButton = createButton('▶ play');
  playButton.position(400, 20);
  playButton.mousePressed(playCurrent);

  stopButton = createButton('■ stop');
  stopButton.position(470, 20);
  stopButton.mousePressed(stopCurrent);

  voiceButton = createButton('🎙 voice control: off');
  voiceButton.position(540, 20);
  voiceButton.mousePressed(toggleVoiceControl);

  highlightSelectedButton();
}

function highlightSelectedButton() {
  for (var i = 0; i < soundButtons.length; i++) {
    soundButtons[i].style('font-weight', i === currentIndex ? 'bold' : 'normal');
  }
}
