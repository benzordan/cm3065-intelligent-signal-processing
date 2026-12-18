// ============================================================================
// TASK 2.1: AUDIO CAPTCHA
// A pre-recorded recording of spoken digits is distorted with random p5.sound
// effects before playback, so that automatic speech recognition struggles
// while humans can still understand it. The answer is recognised from the
// unprocessed recording (see SPEECH RECOGNITION), not stored as metadata.
// ============================================================================

// the pre-recorded captcha recording and the answer recognised from it
var captchaSound;
var expectedAnswer = '';

// reference recordings of the digits 0-9 (same speaker), used as templates
var referenceSounds = [];
var referenceTemplates = [];

// audio processing chain (p5.sound)
var bandPassFilter; // restricts the spectrum to the speech band
var reverbEffect;   // smears the temporal detail of the phonemes
var maskingNoise;   // masks the silent gaps between the digits
var fft;            // frequency analysis for the visualisation

// randomly generated distortion parameters (see randomiseDistortion)
var distortion = {};

// user interface
var playButton, answerInput, submitButton;
var statusMessage = 'Press  ▶ play  and type the code you hear.';
var statusColor = [60, 60, 60];

function preload() {
  // default recording, plus one reference recording per digit
  captchaSound = loadSound('assets/7392.wav');
  for (var d = 0; d <= 9; d++) {
    referenceSounds[d] = loadSound('assets/digits/' + d + '.wav');
  }
}

function setup() {
  createCanvas(700, 420);

  // construct the processing chain: source -> band-pass -> reverb -> output
  bandPassFilter = new p5.BandPass();
  reverbEffect = new p5.Reverb();
  maskingNoise = new p5.Noise('pink');
  fft = new p5.FFT(0.2, 2048); // analysis parameters taken from Exercise 8

  captchaSound.disconnect();
  captchaSound.connect(bandPassFilter);
  bandPassFilter.disconnect();
  bandPassFilter.connect(reverbEffect);

  // build the templates, then recognise the answer from the raw recording
  buildReferenceTemplates();
  expectedAnswer = recogniseDigits(captchaSound) || '';

  randomiseDistortion();
  gui_configuration();
}

function draw() {
  background(245);

  // [Information]
  fill(60);
  noStroke();
  textAlign(CENTER, CENTER);
  textSize(15);
  text('Play the audio file and submit your answer.', width / 2, 38);

  drawVisualisation();

  // [Result]
  fill(statusColor[0], statusColor[1], statusColor[2]);
  textSize(16);
  text(statusMessage, width / 2, 380);
}

// ============================================================================
// SPEECH RECOGNITION: recognising the digits in the unprocessed recording
// Two feature extraction stages: (1) time domain — the RMS energy of each
// frame segments the recording into digits; (2) frequency domain — the MFCCs
// of each segment are matched against reference templates of the digits 0-9.
// ============================================================================

var FRAME_SIZE = 512;     // samples per analysis frame (a power of two)
var TEMPLATE_FRAMES = 20; // each digit is resampled to this many MFCC frames

// time domain: segment the recording using an adaptive RMS energy threshold
function segmentUtterances(samples, sampleRate) {
  var nFrames = Math.floor(samples.length / FRAME_SIZE);
  var rms = [];
  var maxRms = 0;
  for (var i = 0; i < nFrames; i++) {
    var sum = 0;
    for (var j = i * FRAME_SIZE; j < (i + 1) * FRAME_SIZE; j++) {
      sum += samples[j] * samples[j];
    }
    rms[i] = Math.sqrt(sum / FRAME_SIZE);
    maxRms = Math.max(maxRms, rms[i]);
  }

  // threshold relative to the peak, so segmentation ignores the overall level
  var threshold = 0.12 * maxRms;
  var mergeGap = Math.round(0.15 * sampleRate / FRAME_SIZE); // gaps <150 ms = same word
  var minLen = Math.round(0.12 * sampleRate / FRAME_SIZE);   // segments <120 ms discarded

  var segments = [];
  var start = -1;
  for (var f = 0; f < nFrames; f++) {
    var voiced = rms[f] > threshold;
    if (voiced && start < 0) start = f;
    if (start >= 0 && (!voiced || f === nFrames - 1)) {
      var end = voiced ? f : f - 1;
      var prev = segments[segments.length - 1];
      if (prev && start - prev.end <= mergeGap) prev.end = end;
      else segments.push({ start: start, end: end });
      start = -1;
    }
  }

  return segments
    .filter(function (s) { return s.end - s.start + 1 >= minLen; })
    .map(function (s) {
      return samples.subarray(s.start * FRAME_SIZE, (s.end + 1) * FRAME_SIZE);
    });
}

// frequency domain: fixed-length MFCC sequence for one segment (coefficient 0,
// the loudness, is dropped so only the spectral shape is compared)
function computeMfccSequence(samples, sampleRate) {
  Meyda.bufferSize = FRAME_SIZE;
  Meyda.sampleRate = sampleRate;

  var mfccs = [];
  for (var i = 0; i + FRAME_SIZE <= samples.length; i += FRAME_SIZE) {
    mfccs.push(Meyda.extract('mfcc', samples.subarray(i, i + FRAME_SIZE)));
  }
  if (mfccs.length === 0) return null;

  var seq = [];
  for (var k = 0; k < TEMPLATE_FRAMES; k++) {
    var pos = (k * (mfccs.length - 1)) / (TEMPLATE_FRAMES - 1);
    var lo = Math.floor(pos), hi = Math.ceil(pos), t = pos - lo;
    for (var c = 1; c < mfccs[0].length; c++) {
      seq.push(mfccs[lo][c] * (1 - t) + mfccs[hi][c] * t);
    }
  }
  return seq;
}

// one template per digit, built from the longest voiced segment of its clip
function buildReferenceTemplates() {
  for (var d = 0; d <= 9; d++) {
    var buffer = referenceSounds[d].buffer;
    var samples = buffer.getChannelData(0);
    var segs = segmentUtterances(samples, buffer.sampleRate);
    segs.sort(function (a, b) { return b.length - a.length; });
    referenceTemplates[d] = computeMfccSequence(segs[0] || samples, buffer.sampleRate);
  }
}

// segment, extract features, then classify each segment by nearest template
function recogniseDigits(soundFile) {
  if (!soundFile || !soundFile.buffer) return null;
  var buffer = soundFile.buffer;
  var segments = segmentUtterances(buffer.getChannelData(0), buffer.sampleRate);
  if (segments.length === 0) return null;

  var digits = '';
  segments.forEach(function (segment, s) {
    var features = computeMfccSequence(segment, buffer.sampleRate);
    if (!features) return;
    var best = -1;
    var bestDist = Infinity;
    for (var d = 0; d <= 9; d++) {
      var dist = 0;
      for (var i = 0; i < features.length; i++) {
        var diff = features[i] - referenceTemplates[d][i];
        dist += diff * diff;
      }
      if (dist < bestDist) { bestDist = dist; best = d; }
    }
    console.log('segment ' + s + ' -> digit ' + best +
      ' (distance ' + Math.round(bestDist) + ')');
    digits += best;
  });
  return digits;
}

// ============================================================================
// RANDOM DISTORTION GENERATION
// New random parameters are generated for every playback, so each captcha
// sounds different and cannot be attacked by replay. The ranges were tuned by
// listening: enough to disturb recognition, still intelligible to a human.
// ============================================================================
function randomiseDistortion() {
  distortion = {
    rate: random(0.8, 1.25),       // mild speed/pitch variation
    filterFreq: random(900, 1800), // band centred on the speech range
    filterRes: random(1, 3),       // gentle slope preserves the consonants
    reverbTime: random(0.5, 1.5),
    reverbDecay: random(1, 2),
    reverbMix: random(0.25, 0.45), // mostly dry signal with a moderate tail
    noiseLevel: random(0.01, 0.04) // noise stays below the voice level
  };
}

// ============================================================================
// AUDIO PROCESSING FUNCTION
// The random parameters are applied to the chain (source -> band-pass ->
// reverb -> output, with pink noise added) and the processed recording is
// played through the speakers.
// ============================================================================
function playProcessedAudio() {
  userStartAudio(); // browsers require a user gesture before audio playback

  if (!captchaSound || !captchaSound.isLoaded()) {
    setStatus('The audio file is still loading — try again.', [180, 40, 40]);
    return;
  }
  if (captchaSound.isPlaying()) captchaSound.stop();

  randomiseDistortion();

  captchaSound.rate(distortion.rate);
  bandPassFilter.freq(distortion.filterFreq);
  bandPassFilter.res(distortion.filterRes);
  reverbEffect.set(distortion.reverbTime, distortion.reverbDecay);
  reverbEffect.drywet(distortion.reverbMix);

  // the masking noise is only active while the voice is playing
  maskingNoise.amp(distortion.noiseLevel);
  maskingNoise.start();
  captchaSound.onended(function () {
    maskingNoise.stop();
  });

  captchaSound.play();
  setStatus('Playing... type the code you hear.', [60, 60, 60]);
}

// ============================================================================
// AUDIO VISUALISATION FUNCTION (based on Exercise 8)
// The real-time frequency spectrum of the processed signal is drawn as
// vertical bars (one per FFT bin) rising from the bottom of the panel.
// ============================================================================
function drawVisualisation() {
  var vx = 20, vy = 60, vw = width - 40, vh = 240;

  var spectrum = fft.analyze();

  push();
  translate(vx, vy);
  noStroke();
  fill(60);
  rect(0, 0, vw, vh, 6);
  fill(255, 0, 0);
  for (var i = 0; i < spectrum.length; i++) {
    var x = map(i, 0, spectrum.length, 0, vw);
    var h = -vh + map(spectrum[i], 0, 255, vh, 0);
    rect(x, vh, vw / spectrum.length, h);
  }
  pop();
}

// ============================================================================
// ANSWER VALIDATION
// The user input is compared with the answer recognised from the recording.
// ============================================================================
function validateAnswer() {
  var given = answerInput.value().replace(/\s+/g, '').toLowerCase();

  if (expectedAnswer === '') {
    setStatus('No captcha voice recognised yet.', [180, 120, 20]);
    return;
  }
  if (given === '') {
    setStatus('Type the code you heard before submitting.', [180, 120, 20]);
    return;
  }

  if (given === expectedAnswer.toLowerCase()) {
    setStatus('✔ Correct — you are human!', [30, 140, 60]);
  } else {
    setStatus('✘ Wrong answer — play again and retry.', [180, 40, 40]);
    answerInput.value('');
  }
}

function setStatus(message, color) {
  statusMessage = message;
  statusColor = color;
}

// user interface: play button, answer text box and submit button
function gui_configuration() {
  playButton = createButton('▶ play');
  playButton.position(20, 20);
  playButton.mousePressed(playProcessedAudio);

  answerInput = createInput('');
  answerInput.position(160, 310);
  answerInput.size(280, 22);
  answerInput.attribute('placeholder', 'Type your answer');

  submitButton = createButton('Submit');
  submitButton.position(460, 310);
  submitButton.mousePressed(validateAnswer);
}
