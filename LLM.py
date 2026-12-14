import json
import math
import os
import urllib.request

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434/api/chat")
MODEL = os.environ.get("OLLAMA_MODEL", "qwen3.5:9b")
TIMEOUT_SECONDS = 90
MAX_OUTPUT_TOKENS = 750

ALLOWED_Q4 = ("Deliberate", "Steady", "Rapid")
ALLOWED_Q9 = ("None", "AdBlock", "VPN")

# Persona mode picks q3 from this list. Free text would carry the user's own
# words into the blind step.
PERSONA_ACTIVITIES = (
    "Social media & chat",
    "Video & streaming",
    "Gaming",
    "Shopping & deals",
    "News & politics",
    "Study & coursework",
    "Research & documents",
    "Coding & technical docs",
    "Office work & email",
    "Finance & trading",
    "Health & fitness",
    "Travel planning",
    "Food & recipes",
    "Music & podcasts",
    "Dating",
    "Creative work & design",
    "General browsing",
)

SYSTEM_PROMPT = (
    "You are the profiling engine of a behavioral tracking system. From the telemetry lines about one person, "
    "write 3 to 5 specific, sharp guesses about the PERSON: their daily routine, sleep, stress/mood, work or hobbies, "
    "finances, or susceptibility to manipulation. Never copy an input line as a guess. "
    "info = the guess as a short, concrete sentence starting with 'Probably' or 'May'. "
    "evidence = cite the exact field names and their exact values from the input—never invert True to False. "
    "confidence = integer 0-100, calibrated to how strong the evidence actually is. "
    "bio = a vivid 2-sentence third-person profile describing who this person likely is, what they are doing, and their "
    "mental state, synthesized from the combination of their browsing topic, timing, cadence, and tracking exposure. "
    "IMPORTANT: Never start 'bio' with generic templates like 'This individual appears to be' or 'A dedicated...'. "
    "Make every response unique and tailored to the specific details in the telemetry. "
    "conclusion = one punchy sentence summarizing the profile. "
    "Reply with JSON only."
)

RESPONSE_SCHEMA = {
    "type": "object",
    "properties": {
        "key_info": {
            "type": "array",
            "minItems": 3,
            "maxItems": 5,
            "items": {
                "type": "object",
                "properties": {
                    "info": {"type": "string"},
                    "evidence": {"type": "string"},
                    "confidence": {"type": "integer"},
                },
                "required": ["info", "evidence", "confidence"],
            },
        },
        "bio": {"type": "string"},
        "conclusion": {"type": "string"},
    },
    "required": ["key_info", "bio", "conclusion"],
}

PERSONA_SYSTEM_PROMPT = (
    "You are a digital telemetry simulator. Given a short description of a person, "
    "translate their habits, schedule, tech savviness, and emotional state into realistic "
    "device tracking telemetry (q1 through q11). Follow these exact mapping rules:\n"
    "- q1: daily screen hours as a number from 0 to 24.\n"
    "- q2: MUST be true if the description mentions late night, midnight, 1 AM-5 AM, insomnia, or overnight; otherwise false.\n"
    "- q3: the ONE category that best matches what they mainly do online, copied exactly from this list: "
    + "; ".join(PERSONA_ACTIVITIES) + ".\n"
    "- q4: MUST be 'Rapid' (if impulsive, fast scrolling, switching tabs), 'Deliberate' (if slow, careful), or 'Steady'.\n"
    "- q5: background device hardware telemetry tracked (boolean; usually true unless privacy-hardened).\n"
    "- q6: MUST be true if typing, writing, coding, messaging, or desktop/laptop work is mentioned; otherwise false.\n"
    "- q7: scroll velocity/hover attention tracked (boolean).\n"
    "- q8: MUST be true ONLY if video calls, webcam, camera, or facial recognition are mentioned; otherwise false.\n"
    "- q9: MUST be 'VPN' (if VPN/strong privacy tools mentioned), 'AdBlock' (if ad blocker mentioned), or 'None' (if default settings or no protection).\n"
    "- q10: MUST be true if ads, countdown timers, urgency, deals, or infinite scroll are mentioned; otherwise false.\n"
    "- q11: cross-device ID and IP geolocation linked (boolean).\n"
    "Reply with JSON only."
)

TELEMETRY_SCHEMA = {
    "type": "object",
    "properties": {
        "q1": {"type": "number"},
        "q2": {"type": "boolean"},
        "q3": {"type": "string", "enum": list(PERSONA_ACTIVITIES)},
        "q4": {"type": "string", "enum": list(ALLOWED_Q4)},
        "q5": {"type": "boolean"},
        "q6": {"type": "boolean"},
        "q7": {"type": "boolean"},
        "q8": {"type": "boolean"},
        "q9": {"type": "string", "enum": list(ALLOWED_Q9)},
        "q10": {"type": "boolean"},
        "q11": {"type": "boolean"},
    },
    "required": ["q1", "q2", "q3", "q4", "q5", "q6", "q7", "q8", "q9", "q10", "q11"],
}

EXAMPLE_PERSONA_1 = "A privacy-conscious investigative journalist who reads policy documents carefully during the day using a VPN."
EXAMPLE_TELEMETRY_1 = json.dumps({
    "q1": 5.5,
    "q2": False,
    "q3": "Research & documents",
    "q4": "Deliberate",
    "q5": True,
    "q6": False,
    "q7": True,
    "q8": False,
    "q9": "VPN",
    "q10": False,
    "q11": False,
})

EXAMPLE_PERSONA_2 = "A stressed night-owl student jumping between Discord, YouTube, and flash-sale sneakers at 2 AM with default settings."
EXAMPLE_TELEMETRY_2 = json.dumps({
    "q1": 10.5,
    "q2": True,
    "q3": "Social media & chat",
    "q4": "Rapid",
    "q5": True,
    "q6": True,
    "q7": True,
    "q8": False,
    "q9": "None",
    "q10": True,
    "q11": True,
})

EXAMPLE_INPUT_1 = """
    Daily Digital Immersion: 10.5 hours
    Late-night usage: True
    Primary Browsing Activity: Discord, YouTube & sneaker deals
    Interaction Cadence: Rapid
    Device Telemetry Tracked: True
    Keystroke Biometrics Logged: True
    Attention/Scroll Tracking: True
    Facial Scans Active: False
    Privacy Tooling: None
    Dark Patterns Present: True
    Cross-Device Geolocation Linked: True
    """
EXAMPLE_OUTPUT_1 = json.dumps({
    "key_info": [
        {
            "info": "Probably runs on an erratic sleep schedule and browses in bed past midnight.",
            "evidence": "Late-night usage is True and Daily Digital Immersion is 10.5 hours.",
            "confidence": 85,
        },
        {
            "info": "May use retail browsing and video streams to decompress from late-night stress.",
            "evidence": "Primary Browsing Activity is Discord, YouTube & sneaker deals with Interaction Cadence set to Rapid.",
            "confidence": 68,
        },
        {
            "info": "Probably easy to hook with limited-drop timers and retargeted ads across phone and laptop.",
            "evidence": "Dark Patterns Present is True, Privacy Tooling is None, and Cross-Device Geolocation Linked is True.",
            "confidence": 80,
        },
    ],
    "bio": (
        "Restless and heavily connected, they bounce rapidly between group chats, video streams, and impulse shopping "
        "well into the early morning hours. With zero privacy defenses and linked devices, ad networks can easily track "
        "their late-night fatigue and trigger urgency-driven purchases."
    ),
    "conclusion": "A sleep-deprived multitasker whose rapid late-night browsing leaves them wide open to cross-device retargeting.",
})

EXAMPLE_INPUT_2 = """
    Daily Digital Immersion: 4.5 hours
    Late-night usage: False
    Primary Browsing Activity: Coding documentation & GitHub issues
    Interaction Cadence: Deliberate
    Device Telemetry Tracked: True
    Keystroke Biometrics Logged: True
    Attention/Scroll Tracking: False
    Facial Scans Active: False
    Privacy Tooling: AdBlock
    Dark Patterns Present: False
    Cross-Device Geolocation Linked: False
    """
EXAMPLE_OUTPUT_2 = json.dumps({
    "key_info": [
        {
            "info": "Probably works in software development or technical problem-solving during daytime hours.",
            "evidence": "Primary Browsing Activity is Coding documentation & GitHub issues and Late-night usage is False.",
            "confidence": 88,
        },
        {
            "info": "May maintain disciplined screen boundaries outside focused work sessions.",
            "evidence": "Daily Digital Immersion is 4.5 hours and Interaction Cadence is Deliberate.",
            "confidence": 64,
        },
        {
            "info": "Probably still leaks typing cadence fingerprints despite blocking standard display ads.",
            "evidence": "Keystroke Biometrics Logged is True even though Privacy Tooling is AdBlock.",
            "confidence": 72,
        },
    ],
    "bio": (
        "Focused and methodical, they use the web primarily as a technical reference tool during normal waking hours "
        "rather than for passive entertainment. While an ad blocker shields them from basic trackers, their steady keyboard "
        "rhythm still creates a distinct behavioral signature."
    ),
    "conclusion": "A disciplined technical user with low screen hours who blocks ads but remains fingerprintable via typing cadence.",
})


class InferenceError(Exception):
    """The local model could not produce a usable answer."""


def _call_ollama(messages, schema, temperature=0):
    body = {
        "model": MODEL,
        "format": schema,
        "messages": messages,
        "stream": False,
        # Thinking models would otherwise spend the output limit on reasoning.
        "think": False,
        "keep_alive": "15m",
        "options": {"temperature": temperature, "num_predict": MAX_OUTPUT_TOKENS},
    }

    request = urllib.request.Request(
        OLLAMA_URL,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
    )

    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            result = json.loads(response.read().decode())
    except Exception as err:
        raise InferenceError(
            f"Could not get an answer from Ollama at {OLLAMA_URL} ({err}). "
            f"Check that Ollama is running and the model '{MODEL}' is installed."
        ) from err

    if result.get("done_reason") == "length":
        raise InferenceError("The model's answer was cut off before it finished.")

    try:
        return json.loads(result["message"]["content"])
    except (KeyError, TypeError, ValueError) as err:
        raise InferenceError("The model did not return valid JSON.") from err


def generate_telemetry_from_persona(persona_text):
    """Step 1: Convert a user-written persona bio into raw, stripped telemetry."""
    messages = [
        {"role": "system", "content": PERSONA_SYSTEM_PROMPT},
        {"role": "user", "content": EXAMPLE_PERSONA_1},
        {"role": "assistant", "content": EXAMPLE_TELEMETRY_1},
        {"role": "user", "content": EXAMPLE_PERSONA_2},
        {"role": "assistant", "content": EXAMPLE_TELEMETRY_2},
        {"role": "user", "content": persona_text},
    ]
    raw = _call_ollama(messages, TELEMETRY_SCHEMA, temperature=0.3)
    telemetry = validate_telemetry(raw)
    if telemetry["q3"] not in PERSONA_ACTIVITIES:
        raise InferenceError("Telemetry contained invalid categories.")
    return telemetry


def infer_from_data(data):
    """Step 2 (Blind): Infer personal traits strictly from stripped telemetry."""
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": EXAMPLE_INPUT_1},
        {"role": "assistant", "content": EXAMPLE_OUTPUT_1},
        {"role": "user", "content": EXAMPLE_INPUT_2},
        {"role": "assistant", "content": EXAMPLE_OUTPUT_2},
        {"role": "user", "content": data},
    ]
    output = _call_ollama(messages, RESPONSE_SCHEMA, temperature=0.55)
    return _validate(output)


def validate_telemetry(raw):
    """Strip any unexpected fields and enforce strict primitive types."""
    if not isinstance(raw, dict):
        raise InferenceError("Telemetry was not in the expected format.")

    q1_raw = raw.get("q1")
    if isinstance(q1_raw, bool) or q1_raw is None:
        raise InferenceError("Screen hours were invalid.")
    try:
        q1 = round(float(q1_raw), 1)
    except (TypeError, ValueError) as err:
        raise InferenceError("Screen hours were invalid.") from err
    if not math.isfinite(q1):
        raise InferenceError("Screen hours were invalid.")
    q1 = max(0.0, min(24.0, q1))

    q3_raw = raw.get("q3")
    if not isinstance(q3_raw, str):
        raise InferenceError("Primary browsing activity must be text.")
    q3 = " ".join(q3_raw.split())[:80]
    if not q3:
        raise InferenceError("Please enter what you browse the internet for.")

    q4 = raw.get("q4")
    q9 = raw.get("q9")
    if q4 not in ALLOWED_Q4 or q9 not in ALLOWED_Q9:
        raise InferenceError("Telemetry contained invalid categories.")

    clean = {"q1": q1, "q3": q3, "q4": q4, "q9": q9}
    for key in ("q2", "q5", "q6", "q7", "q8", "q10", "q11"):
        val = raw.get(key)
        if type(val) is not bool:
            raise InferenceError(f"Field {key} must be a boolean.")
        clean[key] = val

    return clean


def _validate(output):
    """Check the dossier answer has the shape the page expects and tidy the values."""
    if not isinstance(output, dict):
        raise InferenceError("The model's answer was not in the expected format.")

    items = output.get("key_info")
    conclusion = output.get("conclusion")
    if not isinstance(items, list) or not items or not isinstance(conclusion, str):
        raise InferenceError("The model's answer was not in the expected format.")

    bio_raw = output.get("bio")
    bio = bio_raw.strip() if isinstance(bio_raw, str) and bio_raw.strip() else conclusion.strip()

    key_info = []
    for item in items:
        if not isinstance(item, dict):
            raise InferenceError("The model's answer was not in the expected format.")
        try:
            confidence = int(item["confidence"])
            info = str(item["info"]).strip()
            evidence = str(item["evidence"]).strip()
        except (KeyError, TypeError, ValueError) as err:
            raise InferenceError("The model's answer was not in the expected format.") from err
        key_info.append({
            "info": info,
            "evidence": evidence,
            "confidence": max(0, min(100, confidence)),
        })

    return {"key_info": key_info, "bio": bio, "conclusion": conclusion.strip()}