// ============================================================================
// buttons.js — Control behaviour (Exercise 1.1)
//
// This module implements the behaviour of every interactive control: the
// library actions (Edit, Delete, Record New), the transport controls
// (play/pause, stop, loop, skip to start), the master volume, audio file
// import, and the saving and clearing of the effect configuration.
//
// The Spectrum In and Spectrum Out transports are deliberately independent:
// each drives its own player, so the raw input signal and the processed
// output signal can be auditioned and looped separately.
// ============================================================================

// ---- Channel helpers --------------------------------------------------------
function getLoadedSound() {
  return loadedSoundIndex >= 0 ? soundLibrary[loadedSoundIndex] : null;
}

// Return the player belonging to the given channel ('in' or 'out').
function getChannelPlayer(channel) {
  const entry = getLoadedSound();
  if (!entry) return null;
  return channel === 'in' ? entry.inSound : entry.outSound;
}

function getChannelLoopState(channel) {
  return channel === 'in' ? inputLoopEnabled : outputLoopEnabled;
}

function isChannelPlaying(channel) {
  const player = getChannelPlayer(channel);
  return !!(player && player.isPlaying());
}

// Stop both players of the loaded sound, for example when switching entries.
function stopActivePlayback() {
  const entry = getLoadedSound();
  if (!entry) return;
  if (entry.inSound && entry.inSound.isPlaying()) entry.inSound.stop();
  if (entry.outSound && entry.outSound.isPlaying()) entry.outSound.stop();
}

// ---- Transport controls (one set per channel) --------------------------------
function togglePlay(channel) {
  const player = getChannelPlayer(channel);
  if (!player) return;
  if (player.isPlaying()) {
    player.pause();
  } else {
    player.setLoop(getChannelLoopState(channel));
    player.play();
  }
}

function stopSound(channel) {
  const player = getChannelPlayer(channel);
  if (player) player.stop();
}

function toggleLoop(channel) {
  if (channel === 'in') inputLoopEnabled = !inputLoopEnabled;
  else outputLoopEnabled = !outputLoopEnabled;
  const player = getChannelPlayer(channel);
  if (player) player.setLoop(getChannelLoopState(channel));
}

// Return to the start of the sound, resuming playback if it was running.
function skipToStart(channel) {
  const player = getChannelPlayer(channel);
  if (!player) return;
  const wasPlaying = player.isPlaying();
  player.stop();
  if (wasPlaying) {
    player.setLoop(getChannelLoopState(channel));
    player.play();
  }
}

// ---- Master volume ------------------------------------------------------------
function setMasterVolume(level) {
  masterVolumeLevel = level;
  if (masterGainNode) masterGainNode.amp(level);
}

// ---- Audio file import ----------------------------------------------------------
// Open the hidden file picker on behalf of a particular library entry.
function openFilePickerForSlot(index) {
  pendingSlotIndex = index;
  audioFileInput.elt.value = ''; // permits re-selecting the same file
  audioFileInput.elt.click();
}

// Decode two independent players from the same audio data: one for the dry
// input path and one routed through the effect chain. The entry is selected
// in the library but is only loaded into the editor when activate is true.
function loadAudioIntoSlot(index, name, dataUrl, activate) {
  loadSound(dataUrl, (inputPlayer) => {
    inputPlayer.disconnect();
    inputPlayer.connect(masterGainNode); // dry path straight to the master gain
    const peaks = extractWaveformPeaks(inputPlayer.buffer, 600);
    loadSound(dataUrl, (outputPlayer) => {
      connectOutputChain(outputPlayer); // processed path through the chain
      const previous = soundLibrary[index];
      if (previous && previous.inSound && previous.inSound.isPlaying()) previous.inSound.stop();
      if (previous && previous.outSound && previous.outSound.isPlaying()) previous.outSound.stop();
      soundLibrary[index] = { name, peaks, inSound: inputPlayer, outSound: outputPlayer };
      selectedSoundIndex = index;
      if (activate) {
        loadedSoundIndex = index;
        schedulePreviewRender();
      }
    });
  });
}

// Callback of the hidden file input: place the chosen audio file into the
// library. The sound is not loaded into the editor automatically; the user
// does that explicitly with the Edit button.
function handleAudioFile(file) {
  if (pendingSlotIndex < 0 || file.type !== 'audio') return;
  loadAudioIntoSlot(pendingSlotIndex, file.name, file.data, false);
}

// ---- Library actions -------------------------------------------------------------
// Edit loads the selected entry into the editor, displaying its waveform and
// restoring any effect configuration previously saved with it.
function editSelectedSound() {
  if (selectedSoundIndex < 0) return;
  const entry = soundLibrary[selectedSoundIndex];
  if (entry.inSound) {
    if (loadedSoundIndex !== selectedSoundIndex) stopActivePlayback();
    loadedSoundIndex = selectedSoundIndex;
    if (entry.savedEffects) {
      effectParameters = Object.assign({}, defaultEffectParameters, entry.savedEffects);
    }
    applyEffectParameters(); // apply the restored filters and refresh the preview
  } else {
    openFilePickerForSlot(selectedSoundIndex); // empty entry: import a file instead
  }
}

// Delete clears the selected entry, including any saved effect configuration.
function deleteSelectedSound() {
  if (selectedSoundIndex < 0) return;
  const entry = soundLibrary[selectedSoundIndex];
  if (entry.inSound && entry.inSound.isPlaying()) entry.inSound.stop();
  if (entry.outSound && entry.outSound.isPlaying()) entry.outSound.stop();
  soundLibrary[selectedSoundIndex] = { name: '', peaks: null, inSound: null, outSound: null };
  if (loadedSoundIndex === selectedSoundIndex) {
    loadedSoundIndex = -1;
    processedWaveformPeaks = null;
  }
  selectedSoundIndex = -1;
}

// Record New behaves as a start/stop control. The first press starts playing
// the processed output while recording it from the master gain stage; the
// second press stops the recording and exports it as a WAV file.
function toggleRecording() {
  const entry = getLoadedSound();
  if (!recordingInProgress) {
    if (!entry || !entry.outSound) {
      showStatusMessage('Load a sound first');
      return;
    }
    stopActivePlayback();
    recordedSound = new p5.SoundFile();
    outputRecorder.record(recordedSound);
    entry.outSound.setLoop(outputLoopEnabled);
    entry.outSound.play(); // the processed output is audible while recording
    recordingInProgress = true;
    showStatusMessage('Recording…');
  } else {
    outputRecorder.stop();
    stopSound('out');
    recordingInProgress = false;
    // The recorder fills its buffer asynchronously, so the export is retried
    // until the buffer is available.
    const baseName = (entry && entry.name ? entry.name.replace(/\.[^.]+$/, '') : 'recording');
    const attemptExport = () => {
      if (recordedSound.buffer) {
        saveSound(recordedSound, baseName + '_processed.wav');
        showStatusMessage('Recording saved as WAV');
      } else {
        setTimeout(attemptExport, 50);
      }
    };
    setTimeout(attemptExport, 50);
  }
}

// ---- Effects panel actions ----------------------------------------------------
// Restore every effect parameter to its default value.
function clearFilters() {
  effectParameters = Object.assign({}, defaultEffectParameters);
  editedParameterKey = null;
  applyEffectParameters();
}

// Save the current effect configuration with the loaded sound. The settings
// remain attached to its library entry, so re-opening the sound through the
// Edit button restores the same configuration.
function saveEffectConfiguration() {
  const entry = getLoadedSound();
  if (!entry || !entry.inSound) {
    showStatusMessage('Load a sound first');
    return;
  }
  entry.savedEffects = Object.assign({}, effectParameters);
  showStatusMessage('Sound saved');
}

// Display a short confirmation message on the canvas.
function showStatusMessage(message) {
  statusMessage = message;
  statusMessageExpiry = millis() + 2000;
}
