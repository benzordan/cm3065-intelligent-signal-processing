// ============================================================================
// audio.js — Audio processing and signal chain (Exercise 1.1)
//
// The processed (output) player is routed through the effect chain in the
// order specified by Figure 2 of the brief:
//   sound file -> low-pass filter -> waveshaper distortion
//              -> dynamic compressor -> reverb -> master gain -> speakers
//
// The input player bypasses the chain entirely, which allows the Spectrum In
// panel to display the raw signal while Spectrum Out presents the processed
// result. In addition to the real-time chain, this module renders the same
// chain offline so that a static preview of the processed waveform can be
// displayed without requiring playback.
// ============================================================================

// The four effect nodes that make up the chain.
let lowPassNode, distortionNode, compressorNode, reverbNode;

// Waveform peaks of the processed signal, shown in the Spectrum Out panel.
// They are recomputed offline whenever a parameter or the loaded sound changes.
let processedWaveformPeaks = null;
let previewRenderTimer = null;

// The reverb impulse response and the distortion curve are comparatively
// expensive to generate, so the previous settings are cached and the nodes
// are only rebuilt when the relevant values have actually changed.
let previousReverbSettings = { duration: null, decayRate: null, reverse: null };
let previousDistortionSettings = { amount: null, oversample: null };

// Construct the chain and connect its final stage to the master gain.
function setupSignalChain() {
  lowPassNode = new p5.Filter('lowpass');
  distortionNode = new p5.Distortion();
  compressorNode = new p5.Compressor();
  reverbNode = new p5.Reverb();

  // Each p5 effect connects itself to the speakers by default, so every
  // node is first disconnected and then wired in series manually.
  lowPassNode.disconnect();
  distortionNode.disconnect();
  compressorNode.disconnect();
  reverbNode.disconnect();

  lowPassNode.connect(distortionNode);
  distortionNode.connect(compressorNode);
  compressorNode.connect(reverbNode);
  reverbNode.connect(masterGainNode); // master volume stage -> speakers

  applyEffectParameters();
}

// Route a player into the first stage of the chain (the low-pass filter).
function connectOutputChain(sound) {
  sound.disconnect();
  sound.connect(lowPassNode);
}

// Transfer the current parameter values from the interface onto the nodes of
// the real-time chain. This function is called whenever a control changes.
function applyEffectParameters() {
  if (!lowPassNode) return;

  // Low-pass filter: plain AudioParam updates, cheap to perform every call.
  lowPassFilter(effectParameters.lowPassCutoff, effectParameters.lowPassResonance);
  lowPassNode.drywet(effectParameters.lowPassDryWet);
  lowPassNode.amp(effectParameters.lowPassOutputLevel);

  // Waveshaper distortion: the transfer curve is only regenerated when the
  // amount or the oversampling option has changed.
  if (effectParameters.distortionAmount !== previousDistortionSettings.amount ||
      effectParameters.distortionOversample !== previousDistortionSettings.oversample) {
    waveshaperDistortion(effectParameters.distortionAmount, effectParameters.distortionOversample);
    previousDistortionSettings = {
      amount: effectParameters.distortionAmount,
      oversample: effectParameters.distortionOversample,
    };
  }
  distortionNode.drywet(effectParameters.distortionDryWet);
  distortionNode.amp(effectParameters.distortionOutputLevel);

  // Dynamic compressor: plain AudioParam updates.
  dynamicCompressor(effectParameters.compressorAttack, effectParameters.compressorKnee,
    effectParameters.compressorRelease, effectParameters.compressorRatio,
    effectParameters.compressorThreshold);
  compressorNode.drywet(effectParameters.compressorDryWet);
  compressorNode.amp(effectParameters.compressorOutputLevel);

  // Reverb: the impulse response is only rebuilt when its shape changes.
  if (effectParameters.reverbDuration !== previousReverbSettings.duration ||
      effectParameters.reverbDecayRate !== previousReverbSettings.decayRate ||
      effectParameters.reverbReverse !== previousReverbSettings.reverse) {
    reverbFilter(effectParameters.reverbDuration, effectParameters.reverbDecayRate,
      effectParameters.reverbReverse);
    previousReverbSettings = {
      duration: effectParameters.reverbDuration,
      decayRate: effectParameters.reverbDecayRate,
      reverse: effectParameters.reverbReverse,
    };
  }
  reverbNode.drywet(effectParameters.reverbDryWet);
  reverbNode.amp(effectParameters.reverbOutputLevel);

  schedulePreviewRender(); // keep the Spectrum Out preview up to date
}

// ---- Static preview of the processed signal ---------------------------------
// The render is debounced so that dragging a slider produces a single render
// once the value settles, rather than one render per frame.
function schedulePreviewRender() {
  clearTimeout(previewRenderTimer);
  previewRenderTimer = setTimeout(renderProcessedPreview, 120);
}

// Render the loaded sound through an offline copy of the chain and cache the
// resulting waveform peaks. The master volume is applied at drawing time.
function renderProcessedPreview() {
  const entry = loadedSoundIndex >= 0 ? soundLibrary[loadedSoundIndex] : null;
  if (!entry || !entry.inSound || !entry.inSound.buffer) {
    processedWaveformPeaks = null;
    return;
  }
  // With no effects applied, the processed signal equals the input signal,
  // so the same peak array is reused and both spectra are identical.
  if (parametersAtDefaults()) {
    processedWaveformPeaks = entry.peaks;
    return;
  }
  renderProcessedPeaks(entry.inSound.buffer, (peaks) => {
    processedWaveformPeaks = peaks || entry.peaks;
  });
}

function parametersAtDefaults() {
  for (const key in defaultEffectParameters) {
    if (effectParameters[key] !== defaultEffectParameters[key]) return false;
  }
  return true;
}

function renderProcessedPeaks(sourceBuffer, onComplete) {
  const sampleRate = sourceBuffer.sampleRate;
  // The buffer is extended for the reverb tail, but only when reverb is
  // actually mixed into the output.
  const tailSeconds = effectParameters.reverbDryWet > 0 ? max(effectParameters.reverbDuration, 0) : 0;
  const totalSamples = max(1, ceil((sourceBuffer.duration + tailSeconds) * sampleRate));
  let offlineContext;
  try {
    offlineContext = new OfflineAudioContext(1, totalSamples, sampleRate);
  } catch (e) {
    onComplete(null);
    return;
  }

  const source = offlineContext.createBufferSource();
  source.buffer = sourceBuffer;
  let node = source;

  // Low-pass filter stage.
  node = buildDryWetStage(offlineContext, node, effectParameters.lowPassDryWet,
    effectParameters.lowPassOutputLevel, (input) => {
      const filter = offlineContext.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = constrain(effectParameters.lowPassCutoff, 10, sampleRate / 2);
      filter.Q.value = constrain(effectParameters.lowPassResonance, 0.0001, 1000);
      input.connect(filter);
      return filter;
    });

  // Waveshaper distortion stage.
  node = buildDryWetStage(offlineContext, node, effectParameters.distortionDryWet,
    effectParameters.distortionOutputLevel, (input) => {
      const shaper = offlineContext.createWaveShaper();
      shaper.curve = createDistortionCurve(effectParameters.distortionAmount);
      shaper.oversample = effectParameters.distortionOversample ? '2x' : 'none';
      input.connect(shaper);
      return shaper;
    });

  // Dynamic compressor stage.
  node = buildDryWetStage(offlineContext, node, effectParameters.compressorDryWet,
    effectParameters.compressorOutputLevel, (input) => {
      const comp = offlineContext.createDynamicsCompressor();
      comp.attack.value = constrain(effectParameters.compressorAttack, 0, 1);
      comp.knee.value = constrain(effectParameters.compressorKnee, 0, 40);
      comp.ratio.value = constrain(effectParameters.compressorRatio, 1, 20);
      comp.threshold.value = constrain(effectParameters.compressorThreshold, -100, 0);
      comp.release.value = constrain(effectParameters.compressorRelease, 0, 1);
      input.connect(comp);
      return comp;
    });

  // Reverb stage.
  node = buildDryWetStage(offlineContext, node, effectParameters.reverbDryWet,
    effectParameters.reverbOutputLevel, (input) => {
      const convolver = offlineContext.createConvolver();
      convolver.buffer = createImpulseResponse(offlineContext,
        max(effectParameters.reverbDuration, 0.001),
        constrain(effectParameters.reverbDecayRate, 0, 100),
        !!effectParameters.reverbReverse);
      input.connect(convolver);
      return convolver;
    });

  node.connect(offlineContext.destination);
  source.start(0);
  offlineContext.startRendering()
    .then((rendered) => onComplete(extractWaveformPeaks(rendered, 600)))
    .catch(() => onComplete(null));
}

// Wrap an effect node in a dry/wet crossfade followed by an output gain,
// mirroring the structure that p5.js uses for its own effects.
function buildDryWetStage(offlineContext, input, dryWet, outputLevel, buildEffect) {
  const dryGain = offlineContext.createGain();
  dryGain.gain.value = 1 - dryWet;
  const wetGain = offlineContext.createGain();
  wetGain.gain.value = dryWet;
  const outputGain = offlineContext.createGain();
  outputGain.gain.value = outputLevel;
  input.connect(dryGain);
  buildEffect(input).connect(wetGain);
  dryGain.connect(outputGain);
  wetGain.connect(outputGain);
  return outputGain;
}

// Transfer curve equivalent to the one used by p5.Distortion, where the
// amount value lies between 0 and 100.
function createDistortionCurve(amount) {
  const k = constrain(amount, 0, 100);
  const samples = 4096;
  const curve = new Float32Array(samples);
  const degree = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + k) * x * 20 * degree) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

// Impulse response for the convolution reverb: noise shaped by a decay
// envelope. A fixed-seed generator is used instead of Math.random() so the
// same settings always yield the same waveform and the preview is stable.
function createImpulseResponse(offlineContext, seconds, decayRate, reverse) {
  const sampleRate = offlineContext.sampleRate;
  const totalSamples = max(1, floor(sampleRate * seconds));
  const impulse = offlineContext.createBuffer(1, totalSamples, sampleRate);
  const channel = impulse.getChannelData(0);
  let seed = 12345;
  for (let i = 0; i < totalSamples; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const noise = (seed / 0x7fffffff) * 2 - 1;
    const position = reverse ? totalSamples - i : i;
    channel[i] = noise * Math.pow(1 - position / totalSamples, decayRate);
  }
  return impulse;
}

// Reduce an audio buffer to a fixed number of signed peak values, which is
// sufficient for drawing the waveform at screen resolution.
function extractWaveformPeaks(buffer, count) {
  const data = buffer.getChannelData(0);
  const blockSize = max(1, floor(data.length / count));
  const peaks = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let peak = 0;
    let magnitude = 0;
    const start = i * blockSize;
    for (let j = 0; j < blockSize; j++) {
      const value = data[start + j] || 0;
      if (Math.abs(value) > magnitude) {
        magnitude = Math.abs(value);
        peak = value;
      }
    }
    peaks[i] = peak;
  }
  return peaks;
}

// ---- Individual effect functions ---------------------------------------------

// Low-pass filter, the first stage of the chain.
function lowPassFilter(cutoffFrequency, resonance) {
  if (!lowPassNode) return;
  lowPassNode.set(constrain(cutoffFrequency, 10, 22050), constrain(resonance, 0.001, 1000));
}

// Waveshaper distortion. The interface expresses the amount on a 0 to 100
// scale, which is mapped onto the 0 to 1 range expected by p5.Distortion;
// the oversample flag selects between the '2x' and 'none' modes.
function waveshaperDistortion(distortionAmount, oversample) {
  if (!distortionNode) return;
  distortionNode.set(constrain(distortionAmount / 100, 0, 1), oversample ? '2x' : 'none');
}

// Dynamic range compressor. Note that p5.Compressor.set() expects the order
// attack, knee, ratio, threshold, release.
function dynamicCompressor(attack, knee, release, ratio, threshold) {
  if (!compressorNode) return;
  compressorNode.set(
    constrain(attack, 0, 1),
    constrain(knee, 0, 40),
    constrain(ratio, 1, 20),
    constrain(threshold, -100, 0),
    constrain(release, 0, 1)
  );
}

// Convolution reverb.
function reverbFilter(reverbDuration, decayRate, reverse) {
  if (!reverbNode) return;
  reverbNode.set(max(reverbDuration, 0.001), constrain(decayRate, 0, 100), !!reverse);
}
