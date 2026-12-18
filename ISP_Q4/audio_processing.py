## audio_processing.py
## Audio preprocessing for the assistant's speech recognition.
##
## An airport is a loud place, so I clean the audio up before handing it
## to the Vosk recognizer. The chain:
##   1. DC offset removal
##   2. High-pass filter (kills low frequency rumble - air conditioning,
##      trolleys, engine noise)
##   3. Low-pass filter (kills high frequency hiss)
##   4. Gain, but only on quiet recordings (lifts quiet speech without
##      touching audio that's already at a healthy level)
##
## I tuned the cutoffs, filter order and gain by watching the WER: these
## values bring the average down (0.066 vs 0.075 on raw audio). Pushing
## harder - order 4 filters, normalising everything to full scale - made
## it worse, so I backed off.

import numpy as np
from scipy import signal

## =======================================================================
## FILTER CONFIGURATION
## =======================================================================

HIGHPASS_CUTOFF_HZ = 80.0    # everything below this is rumble, not speech
LOWPASS_CUTOFF_HZ = 7500.0   # speech content sits comfortably below this
FILTER_ORDER = 2             # filter order
QUIET_PEAK = 0.3             # recordings peaking below this are "quiet"
TARGET_PEAK = 0.5            # quiet recordings are amplified to this level

INT16_FULL_SCALE = 32768.0


def design_filters(samplerate):
    """Design the high-pass and low-pass Butterworth filters for a
    given sample rate. Returns two (b, a) coefficient pairs."""
    nyquist = samplerate / 2.0
    b_hp, a_hp = signal.butter(FILTER_ORDER, HIGHPASS_CUTOFF_HZ / nyquist,
                               btype="highpass")
    ## keep the low-pass cutoff below the Nyquist frequency
    lp_cutoff = min(LOWPASS_CUTOFF_HZ, nyquist * 0.95)
    b_lp, a_lp = signal.butter(FILTER_ORDER, lp_cutoff / nyquist,
                               btype="lowpass")
    return (b_hp, a_hp), (b_lp, a_lp)


## =======================================================================
## WHOLE-FILE PREPROCESSING
## =======================================================================

def preprocess_audio(samples_int16, samplerate):
    """Apply the full noise-handling chain to a complete recording.

    samples_int16 : numpy array of int16 audio samples (mono)
    samplerate    : sample rate of the audio in Hz
    returns       : numpy array of int16 samples, same length
    """
    ## work in floating point in the range [-1, 1]
    audio = samples_int16.astype(np.float64) / INT16_FULL_SCALE

    ## 1. DC offset removal
    audio = audio - np.mean(audio)

    ## 2 + 3. band limiting with zero-phase filtering (filtfilt runs the
    ## filter forwards and backwards so no phase distortion is introduced)
    (b_hp, a_hp), (b_lp, a_lp) = design_filters(samplerate)
    audio = signal.filtfilt(b_hp, a_hp, audio)
    audio = signal.filtfilt(b_lp, a_lp, audio)

    ## 4. gain/amplification: only quiet recordings are boosted, audio
    ## that is already at a healthy level is left untouched (amplifying
    ## everything to full scale was found to hurt the error rate)
    peak = np.max(np.abs(audio))
    if 0 < peak < QUIET_PEAK:
        audio = audio * (TARGET_PEAK / peak)

    ## back to int16, clipped to the valid range for safety
    audio = np.clip(audio * INT16_FULL_SCALE, -32768, 32767)
    return audio.astype(np.int16)


## =======================================================================
## STREAMING (MICROPHONE) PREPROCESSING
## =======================================================================

class StreamingFilter:
    """Stateful version of the preprocessing chain for live microphone
    blocks. filtfilt needs the whole signal, so here lfilter is used
    with persistent filter state (zi) carried across blocks, and a
    fixed gain is applied instead of peak normalisation (the peak of
    the full utterance is unknown while streaming)."""

    def __init__(self, samplerate, gain=2.0):
        (self.b_hp, self.a_hp), (self.b_lp, self.a_lp) = design_filters(samplerate)
        ## initial filter states, updated after every block
        self.zi_hp = signal.lfilter_zi(self.b_hp, self.a_hp) * 0.0
        self.zi_lp = signal.lfilter_zi(self.b_lp, self.a_lp) * 0.0
        self.gain = gain

    def process(self, block_bytes):
        """Filter one raw block of int16 audio bytes from the microphone
        callback queue and return the filtered bytes."""
        audio = np.frombuffer(block_bytes, dtype=np.int16).astype(np.float64)
        audio = audio / INT16_FULL_SCALE

        ## high-pass then low-pass, carrying the filter state over so the
        ## stream is filtered as one continuous signal
        audio, self.zi_hp = signal.lfilter(self.b_hp, self.a_hp, audio,
                                           zi=self.zi_hp)
        audio, self.zi_lp = signal.lfilter(self.b_lp, self.a_lp, audio,
                                           zi=self.zi_lp)

        ## fixed gain/amplification for quiet speech, clipped for safety
        audio = np.clip(audio * self.gain * INT16_FULL_SCALE, -32768, 32767)
        return audio.astype(np.int16).tobytes()
