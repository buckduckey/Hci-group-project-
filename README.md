# The Inference Mirror

HCI group project (Project 14). A prototype that shows what an AI could guess about a person from the data their devices collect, so people can see the consequences of sharing a data type before they agree to it.

The current prototype is a questionnaire about a simulated tracking setup. The answers are sent to a language model running locally through [Ollama](https://ollama.com), which returns a list of guesses with evidence and a confidence value.

No real personal data is used or stored. The model runs on the machine that hosts the app, and no outside AI service is used. If the app is [shared over the internet](#sharing-over-the-internet), what visitors enter travels through Cloudflare to the host machine.

## Requirements

- Python 3.10 or newer
- [Ollama](https://ollama.com/download)
- About 7 GB of free disk space for the model
- A GPU with about 8 GB of video memory or more is recommended (tested on an RTX 3080, 10 GB)

## Setup

1. Install Ollama from <https://ollama.com/download>, then download the model:

   ```
   ollama pull qwen3.5:9b
   ```

2. Install the Python packages (a virtual environment is recommended):

   ```
   python -m venv .venv
   .venv\Scripts\activate          # Windows
   source .venv/bin/activate       # macOS / Linux
   pip install -r requirements.txt
   ```

## Running

1. Start the app:

   ```
   python app.py
   ```

   If Ollama is not already running, the app starts it and stops it again on exit.

2. Open <http://localhost:5000> in a browser.

Open the page through that address, not by double-clicking `index.html`. The page calls the backend at the address it was loaded from, so it does not work when opened from disk.

Status messages (model requests, failures) are written to the terminal that runs `app.py`.

## Sharing over the internet

One PC runs the model and the app; everyone else only needs a browser. A [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/) gives the app a public address without an account or router changes. Ollama itself is not exposed.

1. Install the tunnel client once (Windows):

   ```
   winget install --id Cloudflare.cloudflared
   ```

2. Open a new terminal and start the app with the tunnel:

   ```
   python app.py --share
   ```

3. Send people the `https://….trycloudflare.com` address it prints.

- The host PC must stay on and awake, with the app running.
- The address changes every time the tunnel restarts, and quick tunnels have no uptime guarantee.
- Anyone who has the address can use the app, so share it with care and stop the app (Ctrl+C) when done.
- Requests queue when several people submit at once, and long waits can fail.

## Project layout

| File | Purpose |
| --- | --- |
| `app.py` | Flask app, served by Waitress. Serves the page at `/` and the inference endpoint at `POST /api/infer`. |
| `LLM.py` | Sends the answers to the local model through Ollama and returns its guesses. |
| `index.html` | The questionnaire and the results view. |
| `requirements.txt` | Python dependencies. |

## Use of AI tools

- **In the product:** the inferences shown to the user are generated at run time by Alibaba's `qwen3.5:9b` model, run locally through Ollama.
- **In development:** Claude Code (Anthropic) and Gemini (Google) were used to review the code against the brief and to write this README.

<!-- TODO (team): list any other AI tools used for code, design, data or the report, and what each was used for, before submission. -->
