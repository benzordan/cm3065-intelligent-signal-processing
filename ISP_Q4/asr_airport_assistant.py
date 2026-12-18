## asr_airport_assistant.py
## Speech recognition for the airport virtual assistant.
##
## Using Vosk here (offline wrapper around Kaldi). Went with it because
## everything runs locally - no network round trip, so the assistant
## keeps working even if the connection drops, and there's no latency
## from calling out to a cloud service. The models are small (~50Mb) and
## there's one per language, which makes the English/Italian/Spanish
## switching easy, and it still decodes well on modest hardware.
##
## Airports are loud, so every audio path - files and the live mic - goes
## through the noise filter in audio_processing.py before hitting the
## recognizer.

import os
import sys
import json
import wave
import queue
import unicodedata

import numpy as np
import sounddevice as sd
import vosk

import audio_processing

## =======================================================================
## CONFIGURATION
## =======================================================================

## the languages we support, each pointing at its local Vosk model folder
MODEL_DIRS = {
    "en": "models/vosk-model-small-en-us-0.15",
    "it": "models/vosk-model-small-it-0.22",
    "es": "models/vosk-model-small-es-0.42",
}

LANGUAGE_NAMES = {"en": "English", "it": "Italian", "es": "Spanish"}

AUDIO_DIR = "Ex4_audio_files"
RECORDINGS_DIR = "recordings"
RECORDING_SAMPLERATE = 16000  # mono 16kHz 16-bit, what the models expect

## known-correct transcriptions, used to score the recognizer's output
REFERENCES = {
    ## English
    "checkin.wav": "Where is the check-in desk?",
    "checkin_child.wav": "Where is the check-in desk?",
    "parents.wav": "I have lost my parents.",
    "parents_child.wav": "I have lost my parents.",
    "suitcase.wav": "Please, I have lost my suitcase.",
    "suitcase_child.wav": "Please, I have lost my suitcase.",
    "what_time.wav": "What time is my plane?",
    "what_time_child.wav": "What time is my plane?",
    "where.wav": "Where are the restaurants and shops?",
    "where_child.wav": "Where are the restaurants and shops?",
    ## Italian
    "checkin_it.wav": "Dove e' il bancone?",
    "parents_it.wav": "Ho perso i miei genitori.",
    "suitcase_it.wav": "Per favore, ho perso la mia valigia.",
    "what_time_it.wav": "A che ora e' il mio aereo?",
    "where_it.wav": "Dove sono i ristoranti e i negozi?",
    ## Spanish
    "checkin_es.wav": "¿Dónde están los mostradores?",
    "parents_es.wav": "He perdido a mis padres.",
    "suitcase_es.wav": "Por favor, he perdido mi maleta.",
    "what_time_es.wav": "¿A qué hora es mi avión?",
    "where_es.wav": "¿Dónde están los restaurantes y las tiendas?",
}

## references for my own recordings live in a file so they persist
## between runs
CUSTOM_REFERENCES_FILE = os.path.join(RECORDINGS_DIR, "references.txt")

## =======================================================================
## MODEL LOADING (language selection)
## =======================================================================

loaded_models = {}


def load_model(lang):
    """Load (and cache) the Vosk model for the given language code."""
    if lang in loaded_models:
        return loaded_models[lang]
    model_dir = MODEL_DIRS[lang]
    if not os.path.exists(model_dir):
        print("Please download a model for your language from https://alphacephei.com/vosk/models")
        print("and unpack as '" + model_dir + "' in the current folder.")
        sys.exit(0)
    print("loading", LANGUAGE_NAMES[lang], "model...")
    model = vosk.Model(model_dir)  # load from a folder
    loaded_models[lang] = model
    return model


def guess_language(filepath):
    """Guess the language of an audio file from its name/folder, so the
    evaluation can pick the right model automatically."""
    name = os.path.basename(filepath).lower()
    folder = os.path.basename(os.path.dirname(filepath)).upper()
    if name.endswith("_it.wav") or folder == "IT":
        return "it"
    if name.endswith("_es.wav") or folder == "ES":
        return "es"
    return "en"

## =======================================================================
## FILE TRANSCRIPTION
## =======================================================================


def transcribe_file(filepath, lang):
    """Transcribe one wav file with the Vosk model for the given
    language. The audio is first passed through the noise-handling
    chain in audio_processing.py."""
    model = load_model(lang)

    with wave.open(filepath) as wf:
        assert wf.getnchannels() == 1, "must be a mono wav"
        assert wf.getsampwidth() == 2, "must be a 16bit wav"
        assert wf.getcomptype() == "NONE", "must be PCM data"

        samplerate = wf.getframerate()
        audio = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16)

    audio = audio_processing.preprocess_audio(audio, samplerate)

    rec = vosk.KaldiRecognizer(model, samplerate)
    texts = []
    ## feed the audio to the recognizer in blocks of 4000 frames
    data = audio.tobytes()
    for start in range(0, len(data), 8000):
        if rec.AcceptWaveform(data[start:start + 8000]):
            res = json.loads(rec.Result())
            texts.append(res["text"])
    res = json.loads(rec.FinalResult())
    texts.append(res["text"])
    return " ".join(t for t in texts if t)

## =======================================================================
## LIVE MICROPHONE RECOGNITION
## =======================================================================


def microphone_recognition(lang):
    """Continuous speech recognition from the microphone. Assumes
    device 0 and uses its native sample rate. Raw audio blocks are
    pushed into a queue by the callback and consumed by the main loop,
    which decouples capturing from processing."""
    model = load_model(lang)

    # assume device 0
    device_info = sd.query_devices(0, "input")
    samplerate = int(device_info["default_samplerate"])
    q = queue.Queue()

    def callback(indata, frames, time, status):
        """audio callback function."""
        if status:
            print(status, file=sys.stderr)
        q.put(bytes(indata))

    ## stateful noise filter, carries its state from one block to the next
    stream_filter = audio_processing.StreamingFilter(samplerate)

    print("listening - speak into the microphone, press Ctrl+C to stop")
    try:
        with sd.RawInputStream(samplerate=samplerate,
                               blocksize=8000,
                               dtype='int16',
                               channels=1, callback=callback):
            rec = vosk.KaldiRecognizer(model, samplerate)
            while True:
                data = stream_filter.process(q.get())
                if rec.AcceptWaveform(data):
                    res = json.loads(rec.Result())
                    if res["text"]:
                        print(res["text"])
    except KeyboardInterrupt:
        print("\nstopped listening")

## =======================================================================
## RECORDING YOUR OWN SENTENCES
## =======================================================================


def record_sentence(lang):
    """Record one of my own sentences as mono 16kHz 16-bit and store its
    reference transcription and language so it can be scored later."""
    print("recording will be evaluated with the",
          LANGUAGE_NAMES[lang], "model (use menu option 1 to change)")
    number = input("record sentence 1 or 2? ").strip()
    if number not in ("1", "2"):
        print("please enter 1 or 2")
        return
    seconds = input("recording length in seconds [5]: ").strip()
    seconds = float(seconds) if seconds else 5.0

    print("recording for", seconds, "seconds - speak now...")
    audio = sd.rec(int(seconds * RECORDING_SAMPLERATE),
                   samplerate=RECORDING_SAMPLERATE,
                   channels=1, dtype='int16')
    sd.wait()
    print("done")

    os.makedirs(RECORDINGS_DIR, exist_ok=True)
    filename = "your_sentence" + number + ".wav"
    filepath = os.path.join(RECORDINGS_DIR, filename)
    with wave.open(filepath, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(RECORDING_SAMPLERATE)
        wf.writeframes(audio.tobytes())
    print("saved", filepath)

    reference = input("type the sentence you just said (reference for WER): ").strip()
    if reference:
        refs = load_custom_references()
        refs[filename] = (lang, reference)
        with open(CUSTOM_REFERENCES_FILE, "w") as f:
            for name, (ref_lang, text) in refs.items():
                f.write(name + "|" + ref_lang + "|" + text + "\n")
        print("reference saved")


def load_custom_references():
    """Load the references for my own recordings, if any.
    Returns a dict mapping filename to (language, text)."""
    refs = {}
    if os.path.exists(CUSTOM_REFERENCES_FILE):
        with open(CUSTOM_REFERENCES_FILE) as f:
            for line in f:
                parts = line.strip().split("|", 2)
                if len(parts) == 3:
                    refs[parts[0]] = (parts[1], parts[2])
    return refs

## =======================================================================
## WORD ERROR RATE
## =======================================================================


def normalise_text(text):
    """Normalise a sentence before WER scoring: lowercase, remove
    accents/diacritics, treat hyphens and punctuation as spaces
    (so 'check-in' matches 'check in', and 'e'' matches 'è')."""
    text = text.lower()
    ## decompose accented characters and drop the combining marks
    text = unicodedata.normalize("NFD", text)
    text = "".join(c for c in text if not unicodedata.combining(c))
    for ch in ".,;:!?¿¡'\"-’":
        text = text.replace(ch, " ")
    return text.split()


def word_error_rate(reference, hypothesis):
    """Word error rate between two sentences:
    WER = (substitutions + deletions + insertions) / words in reference,
    computed with the Levenshtein edit distance at word level."""
    ref = normalise_text(reference)
    hyp = normalise_text(hypothesis)

    ## dp[i][j] = edit distance between ref[:i] and hyp[:j]
    dp = np.zeros((len(ref) + 1, len(hyp) + 1), dtype=int)
    dp[:, 0] = np.arange(len(ref) + 1)  # deletions
    dp[0, :] = np.arange(len(hyp) + 1)  # insertions
    for i in range(1, len(ref) + 1):
        for j in range(1, len(hyp) + 1):
            if ref[i - 1] == hyp[j - 1]:
                dp[i][j] = dp[i - 1][j - 1]
            else:
                dp[i][j] = 1 + min(dp[i - 1][j - 1],  # substitution
                                   dp[i - 1][j],      # deletion
                                   dp[i][j - 1])      # insertion
    return dp[len(ref)][len(hyp)] / max(len(ref), 1)

## =======================================================================
## EVALUATION
## =======================================================================


def evaluate():
    """Run the word error rate over every audio file we have a reference
    for - the EN/IT/ES sample folders plus my own recordings - each with
    its matching language model."""
    custom_refs = load_custom_references()

    ## collect (path, language, reference) for every file we can score
    todo = []
    for folder in ("EN", "IT", "ES"):
        folder_path = os.path.join(AUDIO_DIR, folder)
        if os.path.isdir(folder_path):
            for name in sorted(os.listdir(folder_path)):
                if name in REFERENCES:
                    path = os.path.join(folder_path, name)
                    todo.append((path, guess_language(path), REFERENCES[name]))
    for name, (lang, reference) in sorted(custom_refs.items()):
        path = os.path.join(RECORDINGS_DIR, name)
        if os.path.exists(path):
            todo.append((path, lang, reference))

    print()
    print("=" * 90)
    print(f"{'file':<24} {'lang':<5} {'WER':>6}")
    print("=" * 90)
    wers = {lang: [] for lang in MODEL_DIRS}
    for path, lang, reference in todo:
        hypothesis = transcribe_file(path, lang)
        wer = word_error_rate(reference, hypothesis)
        wers[lang].append(wer)
        print(f"{os.path.basename(path):<24} {lang:<5} {wer:>6.2f}")
        print(f"{'':<4} reference:  {reference}")
        print(f"{'':<4} recognised: {hypothesis}")
    print("=" * 90)
    for lang in wers:
        if wers[lang]:
            avg = sum(wers[lang]) / len(wers[lang])
            print(f"average WER {LANGUAGE_NAMES[lang]:<8}: {avg:.3f}")
    print("=" * 90)

## =======================================================================
## MAIN MENU
## =======================================================================


def choose_language():
    print("languages:")
    for code in MODEL_DIRS:
        print(" ", code, "-", LANGUAGE_NAMES[code])
    choice = input("select language code: ").strip().lower()
    if choice in MODEL_DIRS:
        return choice
    print("unknown language, keeping previous selection")
    return None


def main():
    lang = "en"

    while True:
        print()
        print("=" * 55)
        print(" airport virtual assistant - speech recognition")
        print(" language:", LANGUAGE_NAMES[lang])
        print("=" * 55)
        print(" 1. select language")
        print(" 2. live microphone recognition")
        print(" 3. record your own sentence")
        print(" 4. evaluate WER")
        print(" 0. quit")
        choice = input("> ").strip()

        if choice == "1":
            new_lang = choose_language()
            if new_lang:
                lang = new_lang
        elif choice == "2":
            microphone_recognition(lang)
        elif choice == "3":
            record_sentence(lang)
        elif choice == "4":
            evaluate()
        elif choice == "0":
            break


if __name__ == "__main__":
    main()
