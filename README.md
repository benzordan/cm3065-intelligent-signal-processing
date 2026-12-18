# CM3065 Intelligent Signal Processing: Mid-term Coursework

Mid-term coursework for CM3065 Intelligent Signal Processing (BSc Computer Science, University of London), covering audio effects, audio feature extraction, steganography and speech recognition.

## Contents

- `ISP_Q1/`: p5.js audio application that builds an audio signal chain and applies effects through interactive controls (sketch.js, ui.js, audio.js, buttons.js).
- `ISP_Q2_1/`: audio CAPTCHA. A spoken-digit recording is distorted with random p5.sound effects so automatic speech recognition struggles while people can still understand it.
- `ISP_Q2_2/`: interactive music visualiser (p5.js, p5.speech, Meyda). Audio features such as spectral flux and spectral centroid drive the size and colour of a shape on screen.
- `ISP_Q3/Task3_1.ipynb`: finds a hidden message modulated onto an ultrasonic carrier (around 19 kHz) in one of four recordings, using FFT spectral analysis, then demodulates it back to the audible range.
- `ISP_Q3/Task3_2.ipynb`: embeds and recovers a text message in a WAV file with a keyed least-significant-bit (LSB) steganography method that spreads bits using a seeded shuffle.
- `ISP_Q4/`: offline airport virtual assistant using Vosk speech recognition in English, Italian and Spanish, with noise filtering for loud airport audio (asr_airport_assistant.py, audio_processing.py).

## Audio files

The coursework audio files and the Vosk language models are not included. Add them to the paths referenced in the code to run each part.

## Running Q4

    cd ISP_Q4
    pip install -r requirements.txt
    python asr_airport_assistant.py

## Tech stack

JavaScript (p5.js, p5.sound, Meyda, p5.speech), Python (NumPy, SciPy, librosa, Vosk, sounddevice)

## Author

Ben Zordan
