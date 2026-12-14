import argparse
import atexit
import logging
import math
import shutil
import socket
import subprocess
import time
import urllib.request
from pathlib import Path

from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
from waitress import serve
import LLM
from LLM import (
    infer_from_data,
    generate_telemetry_from_persona,
    validate_telemetry,
    InferenceError,
    MODEL,
    OLLAMA_URL,
)

BASE_DIR = Path(__file__).resolve().parent

app = Flask(__name__)
CORS(app)

MAX_DAILY_HOURS = 24
MAX_PERSONA_CHARS = 1000
PORT = 5000
OLLAMA_TAGS_URL = LLM.OLLAMA_URL.replace('/api/chat', '/api/tags')
OLLAMA_START_SECONDS = 30


@app.route('/')
def index():
    return send_from_directory(BASE_DIR, 'index.html')


def parse_daily_hours(value):
    """Return Q1 as a number of hours in [0, 24], or None if it is not one."""
    if isinstance(value, bool) or value is None:
        return None
    try:
        hours = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(hours) or not 0 <= hours <= MAX_DAILY_HOURS:
        return None
    return hours


def format_telemetry_prompt(telemetry, sensor_notes=None):
    """Format stripped telemetry values into the 11-vector prompt for the blind LLM."""
    hours = telemetry['q1']
    base = f"""
    Daily Digital Immersion: {hours:g} hours
    Late-night usage: {telemetry.get('q2')}
    Primary Browsing Activity: {telemetry.get('q3')}
    Interaction Cadence: {telemetry.get('q4')}
    Device Telemetry Tracked: {telemetry.get('q5')}
    Keystroke Biometrics Logged: {telemetry.get('q6')}
    Attention/Scroll Tracking: {telemetry.get('q7')}
    Facial Scans Active: {telemetry.get('q8')}
    Privacy Tooling: {telemetry.get('q9')}
    Dark Patterns Present: {telemetry.get('q10')}
    Cross-Device Geolocation Linked: {telemetry.get('q11')}
    """
    if isinstance(sensor_notes, str) and sensor_notes.strip():
        clean_notes = " ".join(sensor_notes.split())[:300]
        base += f"\n    Live Session Measurements: {clean_notes}\n"
    return base


@app.route('/api/infer', methods=['POST'])
def infer():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Request body must be a JSON object."}), 400

    hours = parse_daily_hours(data.get('q1'))
    if hours is None:
        return jsonify({"error": f"Q1 must be a number of hours between 0 and {MAX_DAILY_HOURS}."}), 400

    try:
        telemetry = validate_telemetry(dict(data, q1=hours))
        prompt_text = format_telemetry_prompt(telemetry, data.get('sensor_notes'))
        result = infer_from_data(prompt_text)
    except InferenceError as err:
        print(f"-> Inference failed: {err}")
        return jsonify({"error": str(err)}), 502

    return jsonify(result)


@app.route('/api/persona', methods=['POST'])
def simulate_persona():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Request body must be a JSON object."}), 400

    persona = data.get('persona')
    if not isinstance(persona, str) or not persona.strip():
        return jsonify({"error": "Please enter a short description of a person."}), 400
    if len(persona) > MAX_PERSONA_CHARS:
        return jsonify({"error": f"Persona description must be under {MAX_PERSONA_CHARS} characters."}), 400

    try:
        telemetry = generate_telemetry_from_persona(persona.strip())
        stripped_prompt = format_telemetry_prompt(telemetry)
        inference = infer_from_data(stripped_prompt)
    except InferenceError as err:
        print(f"-> Persona simulation failed: {err}")
        return jsonify({"error": str(err)}), 502

    return jsonify({
        "telemetry": telemetry,
        "inference": inference,
    })


def ollama_running():
    try:
        urllib.request.urlopen(OLLAMA_TAGS_URL, timeout=3).close()
        return True
    except OSError:
        return False


def port_in_use(port):
    with socket.socket() as probe:
        probe.settimeout(1)
        return probe.connect_ex(('127.0.0.1', port)) == 0


def start_process(command, **options):
    """Start a helper program and stop it again when the app exits."""
    process = subprocess.Popen(command, **options)
    atexit.register(process.terminate)
    return process


def ensure_ollama():
    """Start `ollama serve` in the background unless Ollama already answers."""
    if ollama_running():
        return
    executable = shutil.which('ollama')
    if executable is None:
        raise SystemExit("Ollama is not installed. Get it from https://ollama.com/download")

    print("Starting Ollama...")
    process = start_process([executable, 'serve'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    deadline = time.monotonic() + OLLAMA_START_SECONDS
    while not ollama_running():
        if process.poll() is not None or time.monotonic() > deadline:
            raise SystemExit("Ollama did not start. Run `ollama serve` to see why.")
        time.sleep(0.5)


def main():
    parser = argparse.ArgumentParser(description="Run The Inference Mirror.")
    parser.add_argument('--share', action='store_true',
                        help="also open a public Cloudflare tunnel to the app")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(name)s: %(message)s')

    cloudflared = shutil.which('cloudflared') if args.share else None
    if args.share and cloudflared is None:
        raise SystemExit("--share needs cloudflared: winget install --id Cloudflare.cloudflared")

    # Checked by hand because Windows lets a second server take a port that is
    # already in use. This also keeps the tunnel off some other program.
    if port_in_use(PORT):
        raise SystemExit(f"Port {PORT} is already in use. Is the app already running?")

    print(f"Starting The Inference Mirror -> Model: {MODEL} | Ollama: {OLLAMA_URL}")
    ensure_ollama()
    if args.share:
        start_process([cloudflared, 'tunnel', '--url', f'http://127.0.0.1:{PORT}'])

    # Listen on this PC only; other people connect through the tunnel.
    # Flask's debug server must not be used here: its debugger can run code.
    print(f"Serving on http://localhost:{PORT} (Ctrl+C to stop)")
    serve(app, host='127.0.0.1', port=PORT)


if __name__ == '__main__':
    main()
