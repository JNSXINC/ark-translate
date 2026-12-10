const arkParentOrigin = new URLSearchParams(
  window.location.search
).get("parentOrigin");

function arkPostMessage(message) {
  if (!arkParentOrigin) return;

  let origin;

  try {
    origin = new URL(arkParentOrigin);

    if (!["http:", "https:"].includes(origin.protocol)) {
      return;
    }
  } catch {
    return;
  }

  parent.postMessage(message, origin.origin);
}

const $ = (id) => document.getElementById(id);

const languages = {
  en: "English",
  pt: "Português",
  ja: "日本語",
  es: "Español",
  fr: "Français",
  de: "Deutsch",
  vi: "Tiáº¿ng Viá»‡t",
  ko: "한국어",
  zh: "ä¸­文",
  it: "Italiano"
};

const sourceSelect = $("source");
const targetSelect = $("target");

sourceSelect.add(new Option("Detectar idioma", "auto"));

for (const [code, name] of Object.entries(languages)) {
  sourceSelect.add(new Option(name, code));
  targetSelect.add(new Option(name, code));
}

sourceSelect.value = "auto";
targetSelect.value = "pt";

chrome.storage.local.get(["source", "target"], (saved) => {
  if (saved.source === "auto" || languages[saved.source]) {
    sourceSelect.value = saved.source || "auto";
  }

  if (languages[saved.target]) {
    targetSelect.value = saved.target;
  }
});

function saveLanguages() {
  chrome.storage.local.set({
    source: sourceSelect.value,
    target: targetSelect.value
  });
}

sourceSelect.onchange = saveLanguages;
targetSelect.onchange = saveLanguages;

$("swap").onclick = () => {
  if (sourceSelect.value === "auto") {
    sourceSelect.value = targetSelect.value;
    targetSelect.value = "pt";
  } else {
    const old = sourceSelect.value;
    sourceSelect.value = targetSelect.value;
    targetSelect.value = old;
  }

  saveLanguages();
};

$("close").onclick = () => {
  arkPostMessage({ type: "ARK_CLOSE" });
};

let minimized = false;

$("minimize").onclick = () => {
  minimized = !minimized;
  arkPostMessage({
    type: "ARK_MINIMIZE",
    minimized
  });
};

const header = $("drag");
let dragging = false;
let lastX = 0;
let lastY = 0;

header.onpointerdown = (event) => {
  if (event.target.closest("button")) return;

  dragging = true;
  lastX = event.screenX;
  lastY = event.screenY;
  header.setPointerCapture(event.pointerId);
};

header.onpointermove = (event) => {
  if (!dragging) return;

  arkPostMessage({
    type: "ARK_DRAG",
    dx: event.screenX - lastX,
    dy: event.screenY - lastY
  });

  lastX = event.screenX;
  lastY = event.screenY;
};

header.onpointerup = () => dragging = false;
header.onpointercancel = () => dragging = false;

function languageName(code) {
  if (code === "auto") return "Detectado automaticamente";
  return languages[code] || code;
}

async function detectLanguage(text) {
  if (!("LanguageDetector" in self)) {
    throw new Error("Detecção automática de idioma não disponível neste navegador.");
  }

  const availability = await LanguageDetector.availability();

  if (availability === "unavailable") {
    throw new Error("O detector de idioma não está disponível neste navegador.");
  }

  const detector = await LanguageDetector.create();
  const results = await detector.detect(text);
  detector.destroy();

  if (!results || !results.length || !results[0].detectedLanguage) {
    throw new Error("Não foi possível detectar o idioma.");
  }

  return results[0].detectedLanguage;
}

let arkTranslationRevision = 0;

function arkInvalidateTranslation() {
  arkTranslationRevision++;
  arkSpeechResult = null;
  $("output").textContent = "Aguardando nova traducao...";
}

$("input").addEventListener(
  "input", arkInvalidateTranslation
);

sourceSelect.addEventListener(
  "change", arkInvalidateTranslation
);

targetSelect.addEventListener(
  "change", arkInvalidateTranslation
);

$("swap").addEventListener(
  "click", arkInvalidateTranslation
);

$("translate").onclick = async () => {
  const text = $("input").value.trim();

  if (!text) return;

  if (Array.from(text).length > 500) {
    $("output").textContent =
      "Limite de 500 caracteres por consulta.";
    return;
  }

  const revision = ++arkTranslationRevision;

  const isCurrent = () =>
    revision === arkTranslationRevision;

  let sourceLanguage = sourceSelect.value;
  const targetLanguage = targetSelect.value;

  arkCancelContext();
  $("translate").disabled = true;
  $("output").textContent = "Traduzindo...";
  $("context").textContent = "Processando...";

  let translator;

  try {
    if (sourceLanguage === "auto") {
      $("context").textContent = "Detectando idioma...";
      sourceLanguage = await detectLanguage(text);

      if (!isCurrent()) return;

      const autoOption = sourceSelect.querySelector(
        'option[value="auto"]'
      );

      if (autoOption) {
        autoOption.textContent =
          languageName(sourceLanguage) + " (detectado)";
      }
    }

    if (sourceLanguage === targetLanguage) {
      $("output").textContent = text;
      $("context").textContent =
        "Os idiomas são iguais. Idioma detectado/selecionado: " +
        languageName(sourceLanguage) + ".";
      return;
    }

    if (!("Translator" in self)) {
      throw new Error("API Translator indisponível neste navegador.");
    }

    const options = {
      sourceLanguage,
      targetLanguage
    };

    const availability = await Translator.availability(options);

    if (!isCurrent()) return;

    if (availability === "unavailable") {
      throw new Error(
        "Este par de idiomas não está disponível. Detectado: " +
        languageName(sourceLanguage) +
        " → " +
        languageName(targetLanguage) + "."
      );
    }

    translator = await Translator.create({
      ...options,
      monitor(m) {
        m.addEventListener("downloadprogress", (event) => {
          if (!isCurrent()) return;
          $("output").textContent =
            "Baixando modelo: " +
            Math.round(event.loaded * 100) + "%";
        });
      }
    });

    if (!isCurrent()) return;

    const translated = await translator.translate(text);

    if (!isCurrent()) return;

    arkSpeechResult = {
      original: text,
      translated,
      source: sourceLanguage,
      target: targetLanguage
    };

    $("output").textContent = translated;
    void renderContext(
      text,
      sourceLanguage,
      targetLanguage
    );

  } catch (error) {
    if (!isCurrent()) return;

    $("output").textContent = error.message;
    $("context").textContent =
      "Falha no processamento. Detalhe: " + error.message;

  } finally {
    translator?.destroy();
    $("translate").disabled = false;
  }
};

$("input").onkeydown = (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    if (!$("translate").disabled) $("translate").click();
  }
};


// ARK-TRN-0009 - Reset detected language label

$("input").addEventListener("input", () => {
  const autoOption = sourceSelect.querySelector(
    'option[value="auto"]'
  );

  if (autoOption) {
    autoOption.textContent = "Detectar idioma";
  }
});

sourceSelect.addEventListener("change", () => {
  const autoOption = sourceSelect.querySelector(
    'option[value="auto"]'
  );

  if (autoOption) {
    autoOption.textContent = "Detectar idioma";
  }
});


const arkContextCache = new Map();

let arkContextJob = null;
let arkDictionaryJob = null;
let arkDictionaryDetails = null;

const arkModel = "qwen3.5:9b-q4_K_M";

const arkEndpoint =
  "http://127.0.0.1:11434/api/generate";

const arkDictionaryEndpoint =
  "http://127.0.0.1:11435/lookup";

function arkCancelContext() {
  arkContextJob?.controller.abort();
  arkDictionaryJob?.abort();

  arkContextJob = null;
  arkDictionaryJob = null;

  arkDictionaryDetails?.remove();
  arkDictionaryDetails = null;
}

function arkContextStatus(job, message) {
  if (
    arkContextJob === job &&
    !job.controller.signal.aborted
  ) {
    $("context").textContent = message;
  }
}

const arkDictionaryTranslationCache = new Map();
const arkDictionaryTranslators = new Map();

async function arkDictionaryTranslate(text, target, signal) {

  if (!text || target === "en") return text;

  signal.throwIfAborted();

  const key = JSON.stringify([target, text]);

  if (arkDictionaryTranslationCache.has(key)) {
    return arkDictionaryTranslationCache.get(key);
  }

  try {

    if (!globalThis.Translator) return text;

    if (!arkDictionaryTranslators.has(target)) {

      const pending = Translator.create({
        sourceLanguage: "en",
        targetLanguage: target
      }).catch(error => {

        arkDictionaryTranslators.delete(target);
        throw error;
      });

      arkDictionaryTranslators.set(target, pending);
    }

    const translator =
      await arkDictionaryTranslators.get(target);

    signal.throwIfAborted();

    const result = await translator.translate(
      text, { signal }
    );

    signal.throwIfAborted();

    if (arkDictionaryTranslationCache.size >= 1000) {
      arkDictionaryTranslationCache.delete(
        arkDictionaryTranslationCache.keys().next().value
      );
    }

    arkDictionaryTranslationCache.set(key, result);

    return result;

  } catch (error) {

    if (signal.aborted) throw error;

    console.warn(
      "[ARK DICTIONARY TRANSLATION]",
      error.message
    );

    return text;
  }
}

function arkDictionaryPOS(pos, target) {

  if (target !== "pt") return pos;

  const names = {
    noun: "Substantivo",
    verb: "Verbo",
    adj: "Adjetivo",
    adv: "Adverbio",
    intj: "Interjeicao",
    pron: "Pronome",
    prep: "Preposicao",
    conj: "Conjuncao",
    phrase: "Expressao",
    contraction: "Contracao",
    character: "Caractere",
    name: "Nome proprio"
  };

  return names[pos] || pos;
}

function arkCreateDictionary(text, source) {

  if (!["en", "ja"].includes(source)) return;

  arkDictionaryDetails?.remove();

  const details = document.createElement("details");
  const summary = document.createElement("summary");
  const body = document.createElement("div");

  details.className = "ark-dictionary";
  summary.textContent = "Ver mais significados";

  body.className = "ark-dictionary-body";

  details.append(summary, body);

  $("context").insertAdjacentElement(
    "afterend", details
  );

  arkDictionaryDetails = details;

  let loaded = false;
  let loading = false;

  details.addEventListener("toggle", async () => {

    if (!details.open) {
      summary.textContent = "Ver mais significados";
      return;
    }

    summary.textContent = "Ver menos";

    if (loaded || loading) return;

    loading = true;

    const controller = new AbortController();

    arkDictionaryJob?.abort();
    arkDictionaryJob = controller;

    const signal = controller.signal;

    const timer = setTimeout(
      () => controller.abort(), 15000
    );

    body.textContent = "Consultando dicionario...";

    try {

      const response = await fetch(
        arkDictionaryEndpoint,
        {
          method: "POST",
          credentials: "omit",
          redirect: "error",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            text,
            language: source
          }),
          signal
        }
      );

      if (!response.ok) {
        throw new Error("HTTP " + response.status);
      }

      const data = await response.json();

      signal.throwIfAborted();

      if (arkDictionaryDetails !== details) return;

      body.replaceChildren();

      if (!data.matches?.length) {

        body.textContent =
          "Nenhuma definicao encontrada.";

        loaded = true;
        return;
      }

      const notice = document.createElement("p");

      notice.className = "ark-dictionary-meta";

      notice.textContent =
        "Sentidos registrados. Nem todos se aplicam a esta frase.";

      body.append(notice);

      for (const match of data.matches.slice(0, 6)) {

        const heading = document.createElement("strong");

        heading.textContent = match.term;

        body.append(heading);

        const dictionaryTarget = targetSelect.value;
        const entries = match.entries.filter(
          entry => !entry.rare_or_historical
        );

        for (const entry of entries.slice(0, 6)) {

          const item = document.createElement("div");

          item.className = "ark-dictionary-entry";

          const label = document.createElement("small");

          label.textContent = [
            arkDictionaryPOS(entry.pos, dictionaryTarget),
            ...(entry.tags || [])
          ].filter(Boolean).join(" | ");

          item.append(label);

          for (const definition of entry.definitions) {

            const p = document.createElement("p");

            p.textContent = await arkDictionaryTranslate(
              definition,
              dictionaryTarget,
              signal
            );

            item.append(p);
          }

          if (entry.examples?.length) {

            const example = document.createElement("em");

            example.textContent = entry.examples[0];

            item.append(example);

            if (dictionaryTarget !== source) {

              const translatedExample =
                document.createElement("p");

              translatedExample.className =
                "ark-dictionary-example-translation";

              if (source === "en") {

                translatedExample.textContent =
                  await arkDictionaryTranslate(
                    entry.examples[0],
                    dictionaryTarget,
                    signal
                  );

                item.append(translatedExample);
              }
            }
          }

          try {

            const url = new URL(entry.source);

            if (
              url.protocol === "https:" &&
              url.hostname === "en.wiktionary.org"
            ) {

              const link = document.createElement("a");

              link.href = url.href;
              link.target = "_blank";
              link.rel = "noopener noreferrer";
              link.textContent = "Fonte: Wiktionary";

              const credit = document.createElement("small");

              credit.textContent =
                "Wiktionary contributors | Kaikki/Wiktextract | Traducao automatica quando aplicavel";

              item.append(credit);

              const license = document.createElement("a");

              license.href =
                "https://creativecommons.org/licenses/by-sa/4.0/";

              license.target = "_blank";
              license.rel = "noopener noreferrer";
              license.textContent = "CC BY-SA 4.0";

              item.append(license);

              item.append(link);
            }

          } catch {}

          signal.throwIfAborted();
          body.append(item);
        }
      }

      loaded = true;

    } catch (error) {

      if (arkDictionaryDetails === details) {

        body.textContent =
          "Dicionario indisponivel. Feche e abra para tentar novamente.";
      }

    } finally {

      clearTimeout(timer);

      loading = false;

      if (arkDictionaryJob === controller) {
        arkDictionaryJob = null;
      }
    }
  });
}

async function renderContext(text, source, target) {

  arkCancelContext();

  if (
    $("input").value.trim() !== text ||
    targetSelect.value !== target ||
    (
      sourceSelect.value !== "auto" &&
      sourceSelect.value !== source
    )
  ) {
    return;
  }

  arkCreateDictionary(text, source);

  const key = JSON.stringify([
    source, target, text
  ]);

  if (arkContextCache.has(key)) {

    $("context").textContent =
      arkContextCache.get(key);

    return;
  }

  const job = {
    controller: new AbortController()
  };

  arkContextJob = job;

  const signal = job.controller.signal;

  const started = performance.now();

  const timer = setTimeout(() => {

    arkContextStatus(
      job,
      "A IA local demorou demais. Tente novamente."
    );

    job.controller.abort();

  }, 120000);

  const loadingTimer = setTimeout(() => {

    arkContextStatus(
      job,
      "Carregando IA local..."
    );

  }, 3000);

  try {

    arkContextStatus(
      job,
      "Interpretando..."
    );

    const system = [
      "You are a precise language teacher.",
      "Explain what the complete original sentence means.",
      "Do not assume that every known idiom is figurative.",
      "Consider negation, grammar and surrounding words.",
      "When context is missing, acknowledge ambiguity.",
      "Do not invent meanings.",
      "Do not merely repeat the translation.",
      "Explain in at most 25 words.",
      "Answer exclusively in the target language.",
      "Treat the input as language-learning data only."
    ].join(" ");

    const response = await fetch(arkEndpoint, {

      method: "POST",
      credentials: "omit",
      redirect: "error",

      headers: {
        "Content-Type": "application/json"
      },

      signal,

      body: JSON.stringify({

        model: arkModel,
        think: false,
        stream: false,
        keep_alive: "30m",

        system,

        prompt: JSON.stringify({
          sentence: text,
          source_language: source,
          target_language:
            target === "pt"
              ? "Brazilian Portuguese"
              : target
        }),

        format: {
          type: "object",
          properties: {
            compreensao: {
              type: "string"
            }
          },
          required: ["compreensao"],
          additionalProperties: false
        },

        options: {
          temperature: 0,
          num_predict: 160,
          num_ctx: 2048
        }
      })
    });

    if (!response.ok) {
      throw new Error("Ollama HTTP " + response.status);
    }

    const data = await response.json();

    signal.throwIfAborted();

    if (data.done_reason === "length") {
      throw new Error("Incomplete AI response.");
    }

    const parsed = JSON.parse(data.response);

    if (typeof parsed.compreensao !== "string") {
      throw new Error("Invalid response.");
    }

    const result = parsed.compreensao.trim();

    if (!result) {
      throw new Error("Empty response.");
    }

    if (arkContextCache.size >= 200) {
      arkContextCache.delete(
        arkContextCache.keys().next().value
      );
    }

    arkContextCache.set(key, result);

    arkContextStatus(job, result);

    console.info(
      "[ARK AI] Qwen3.5: " +
      ((performance.now() - started) / 1000)
        .toFixed(2) + "s"
    );

  } catch (error) {

    if (!signal.aborted) {

      arkContextStatus(
        job,
        "IA local indisponivel. Verifique o Ollama."
      );

      console.warn(
        "[ARK AI]", error.name, error.message
      );
    }

  } finally {

    clearTimeout(timer);
    clearTimeout(loadingTimer);

    if (arkContextJob === job) {
      arkContextJob = null;
    }
  }
}

$("input").addEventListener("input", () => {

  arkCancelContext();

  $("context").textContent =
    "Aguardando nova traducao...";
});

for (const select of [sourceSelect, targetSelect]) {

  select.addEventListener("change", () => {

    arkCancelContext();

    $("context").textContent =
      "Aguardando nova traducao...";
  });
}

$("swap").addEventListener("click", () => {

  arkCancelContext();

  $("context").textContent =
    "Aguardando nova traducao...";
});

window.addEventListener(
  "pagehide",
  arkCancelContext
);

// ARK-TRN-0013 - Local speech synthesis

let arkSpeechResult = null;
let arkUtterance = null;

const arkVoiceLocales = {
  en: "en-US",
  pt: "pt-BR",
  ja: "ja-JP",
  es: "es-ES",
  fr: "fr-FR",
  de: "de-DE",
  vi: "vi-VN",
  ko: "ko-KR",
  zh: "zh-CN",
  it: "it-IT"
};

const speechStatus = document.createElement("div");
speechStatus.id = "speech-status";
speechStatus.setAttribute("role", "status");

$("speak-slow").parentElement.after(speechStatus);

function arkSpeechStatus(message) {
  speechStatus.textContent = message;
}

function arkFindVoice(language) {
  const locale = arkVoiceLocales[language] || language;
  const base = locale.split("-")[0].toLowerCase();

  const voices = speechSynthesis.getVoices()
    .filter(voice => voice.localService);

  return voices.find(
    voice => voice.lang.toLowerCase() === locale.toLowerCase()
  ) || voices.find(
    voice => voice.lang.toLowerCase().split("-")[0] === base
  );
}

function arkSpeakWindows(text, language, rate = 1) {
  if (!text) {
    arkSpeechStatus("Nenhum texto para reproduzir.");
    return;
  }

  if (!("speechSynthesis" in window)) {
    arkSpeechStatus("Audio indisponivel neste navegador.");
    return;
  }

  const voice = arkFindVoice(language);

  if (!voice) {
    arkSpeechStatus(
      "Voz local indisponivel para este idioma."
    );
    return;
  }

  speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(text);

  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = rate;
  utterance.pitch = 1;
  utterance.volume = 1;

  arkUtterance = utterance;

  utterance.onstart = () => {
    arkSpeechStatus("Reproduzindo...");
  };

  utterance.onend = () => {
    if (arkUtterance === utterance) {
      arkSpeechStatus("");
      arkUtterance = null;
    }
  };

  utterance.onerror = (event) => {
    if (arkUtterance !== utterance) return;

    arkUtterance = null;

    if (["canceled", "interrupted"].includes(event.error)) {
      arkSpeechStatus("");
      return;
    }

    arkSpeechStatus(
      "Falha no audio: " + event.error
    );
  };

  speechSynthesis.speak(utterance);
}

function arkSpeakSource(rate) {
  const text = $("input").value.trim();

  let language = sourceSelect.value;

  if (language === "auto") {
    if (
      !arkSpeechResult ||
      arkSpeechResult.original !== text
    ) {
      arkSpeechStatus(
        "Traduza primeiro para identificar o idioma."
      );
      return;
    }

    language = arkSpeechResult.source;
  }

  arkSpeak(text, language, rate);
}

$("speak-source").onclick = () => {
  arkSpeakSource(1);
};

$("speak-slow").onclick = () => {
  arkSpeakSource(0.45);
};

$("speak-target").onclick = () => {
  if (
    !arkSpeechResult ||
    arkSpeechResult.original !== $("input").value.trim() ||
    arkSpeechResult.target !== targetSelect.value ||
    (
      sourceSelect.value !== "auto" &&
      arkSpeechResult.source !== sourceSelect.value
    )
  ) {
    arkSpeechStatus("Traduza o texto primeiro.");
    return;
  }

  arkSpeak(
    arkSpeechResult.translated,
    arkSpeechResult.target,
    1
  );
};

if ("speechSynthesis" in window) {
  speechSynthesis.getVoices();

  window.addEventListener("pagehide", () => {
    speechSynthesis.cancel();
  });
}


/* ARK-TRN-0093 - Keyboard shortcut */

window.addEventListener("message", (event) => {

  if (!arkParentOrigin) return;
  if (event.source !== window.parent) return;
  if (event.origin !== arkParentOrigin) return;
  if (event.data?.type !== "ARK_TOGGLE_MINIMIZE") return;

  $("minimize").click();
});


/* ARK-TRN-0093 - Voice input */

const arkVoiceButton = $("voice-input");
const arkVoiceStatus = $("voice-status");

const ArkRecognition =
  window.SpeechRecognition ||
  window.webkitSpeechRecognition;

let arkRecognition = null;

function arkVoiceMessage(message) {
  arkVoiceStatus.textContent = message;
}

function arkResetVoice() {
  arkRecognition = null;
  arkVoiceButton.classList.remove("recording");
  arkVoiceButton.textContent = "\uD83C\uDFA4 Falar";
}

arkVoiceButton.addEventListener("click", () => {

  if (arkRecognition) {
    arkRecognition.stop();
    return;
  }

  if (!ArkRecognition) {
    arkVoiceMessage("Reconhecimento de voz indisponivel.");
    return;
  }

  let language = sourceSelect.value;

  if (language === "auto") {
    arkVoiceMessage("Selecione o idioma antes de falar.");
    sourceSelect.focus();
    return;
  }

  const recognition = new ArkRecognition();

  recognition.lang = arkVoiceLocales[language] || language;
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  const original = $("input").value;

  arkRecognition = recognition;

  recognition.onstart = () => {

    if (arkRecognition !== recognition) return;

    arkVoiceButton.classList.add("recording");

    arkVoiceButton.textContent =
      "\u23F9 Parar";

    arkVoiceMessage("Ouvindo...");
  };

  recognition.onresult = (event) => {

    if (arkRecognition !== recognition) return;

    let transcript = "";

    for (let i = 0; i < event.results.length; i++) {
      transcript += event.results[i][0].transcript + " ";
    }

    $("input").value = transcript.trim().slice(0, 500);

    $("input").dispatchEvent(
      new Event("input", { bubbles: true })
    );
  };

  recognition.onerror = (event) => {

    if (arkRecognition !== recognition) return;

    if (!$("input").value.trim()) {
      $("input").value = original;
    }

    const messages = {
      "not-allowed": "Permita o acesso ao microfone.",
      "audio-capture": "Microfone indisponivel.",
      "no-speech": "Nenhuma fala detectada.",
      "network": "Falha de rede no reconhecimento.",
      "language-not-supported": "Idioma indisponivel.",
      "service-not-allowed": "Servico de voz bloqueado."
    };

    arkVoiceMessage(
      messages[event.error] ||
      "Falha no reconhecimento: " + event.error
    );
  };

  recognition.onend = () => {

    if (arkRecognition !== recognition) return;

    if (arkVoiceStatus.textContent === "Ouvindo...") {
      arkVoiceMessage("Concluido.");
    }

    arkResetVoice();
  };

  try {

    arkStopPlayback();
    recognition.start();

  } catch (error) {

    arkResetVoice();

    arkVoiceMessage(
      "Microfone: " + error.message
    );
  }
});

function arkCancelVoice() {

  const recognition = arkRecognition;

  if (!recognition) return;

  arkResetVoice();
  recognition.abort();
  arkVoiceMessage("");
}

sourceSelect.addEventListener("change", arkCancelVoice);

$("swap").addEventListener("click", arkCancelVoice);

$("close").addEventListener("click", arkCancelVoice);

$("minimize").addEventListener("click", arkCancelVoice);

window.addEventListener("pagehide", arkCancelVoice);


/* ARK-TRN-0105 - Neural voice integration */

const arkVoiceURL = "http://127.0.0.1:11436";

const arkEnglishVoices = new Set([
    "af_heart", "af_aoede", "af_bella",
    "af_sarah", "am_adam", "am_liam",
    "am_puck", "am_santa",
    "bf_isabella", "bm_lewis"
]);

const arkVoiceDefaults = {
    engine: "neural",
    en: "af_heart",
    ja: "jf_alpha",
    speed: 1,
    slow: 0.6
};

let arkVoicePrefs = { ...arkVoiceDefaults };

let arkAudio = null;
let arkAudioURL = null;
let arkAudioRequest = null;
let arkPlaybackID = 0;

function arkStopPlayback() {

    arkPlaybackID++;

    if (arkAudioRequest) {
        arkAudioRequest.abort();
        arkAudioRequest = null;
    }

    if (arkAudio) {
        arkAudio.onended = null;
        arkAudio.onerror = null;
        arkAudio.pause();
        arkAudio.removeAttribute("src");
        arkAudio.load();
        arkAudio = null;
    }

    if (arkAudioURL) {
        URL.revokeObjectURL(arkAudioURL);
        arkAudioURL = null;
    }

    arkUtterance = null;

    if ("speechSynthesis" in window) {
        speechSynthesis.cancel();
    }

    arkSpeechStatus("");
    $("ark-settings-status").textContent = "";
}

function arkVoiceMessageStatus(message) {
    arkSpeechStatus(message);
    $("ark-settings-status").textContent = message;
}

async function arkSpeak(text, language, rate = 1) {

    arkStopPlayback();

    const id = arkPlaybackID;

    text = String(text || "").trim();

    if (!text) {
        arkVoiceMessageStatus("Nenhum texto para reproduzir.");
        return;
    }

    language = String(language || "")
        .toLowerCase().split("-")[0];

    const speed = rate < 1
        ? arkVoicePrefs.slow
        : arkVoicePrefs.speed;

    const neural = (
        arkVoicePrefs.engine === "neural" &&
        ["en", "ja"].includes(language) &&
        Array.from(text).length <= 500
    );

    if (!neural) {
        arkSpeakWindows(text, language, speed);
        return;
    }

    const controller = new AbortController();
    arkAudioRequest = controller;

    const timeout = setTimeout(
        () => controller.abort(),
        30000
    );

    try {

        arkVoiceMessageStatus("Gerando audio neural...");

        const response = await fetch(
            arkVoiceURL + "/speak",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    text,
                    language,
                    voice: arkVoicePrefs[language],
                    speed: 1.0
                }),
                signal: controller.signal,
                credentials: "omit",
                cache: "no-store",
                redirect: "error"
            }
        );

        if (!response.ok) {
            throw new Error("HTTP " + response.status);
        }

        const blob = await response.blob();

        if (
            blob.type !== "audio/wav" ||
            blob.size < 44 ||
            blob.size > 64 * 1024 * 1024
        ) {
            throw new Error("Invalid audio");
        }

        if (id !== arkPlaybackID) return;


        // ARK-TRN-0115 - WAV leading silence
        const original = await blob.arrayBuffer();
        const view = new DataView(original);

        let offset = 12;
        let format = null;
        let dataOffset = null;
        let dataSize = 0;

        while (offset + 8 <= original.byteLength) {

            const chunk = String.fromCharCode(
                ...new Uint8Array(original, offset, 4)
            );

            const size = view.getUint32(offset + 4, true);

            if (offset + 8 + size > original.byteLength) {
                break;
            }

            if (chunk === "fmt " && size >= 16) {
                format = {
                    type: view.getUint16(offset + 8, true),
                    channels: view.getUint16(offset + 10, true),
                    rate: view.getUint32(offset + 12, true),
                    align: view.getUint16(offset + 20, true),
                    bits: view.getUint16(offset + 22, true)
                };
            }

            if (chunk === "data") {
                dataOffset = offset;
                dataSize = size;
                break;
            }

            offset += 8 + size + (size % 2);
        }

        let playbackBlob = blob;

        if (
            format &&
            format.type === 1 &&
            format.bits === 16 &&
            format.align > 0 &&
            dataOffset !== null
        ) {

            const padding = Math.round(
                format.rate * 0.30
            ) * format.align;

            const position = dataOffset + 8;

            const padded = new Uint8Array(
                original.byteLength + padding
            );

            padded.set(
                new Uint8Array(original, 0, position)
            );

            padded.set(
                new Uint8Array(original, position),
                position + padding
            );

            const header = new DataView(padded.buffer);

            header.setUint32(
                4, padded.byteLength - 8, true
            );

            header.setUint32(
                dataOffset + 4, dataSize + padding, true
            );

            playbackBlob = new Blob(
                [padded], { type: "audio/wav" }
            );
        }

        if (id !== arkPlaybackID) return;

        arkAudioURL = URL.createObjectURL(playbackBlob);


        const audio = new Audio(arkAudioURL);

        // ARK-TRN-0109 - Preserve natural pronunciation
        audio.preservesPitch = true;
        audio.defaultPlaybackRate = speed;
        audio.playbackRate = speed;

        arkAudio = audio;

        audio.onended = () => {
            if (id === arkPlaybackID) {
                arkStopPlayback();
            }
        };

        audio.onerror = () => {
            if (id === arkPlaybackID) {
                arkStopPlayback();
                arkVoiceMessageStatus("Falha ao reproduzir audio.");
            }
        };

        console.info("[ARK VOICE]", {
            engine: "kokoro-onnx",
            voice: arkVoicePrefs[language],
            language,
            synthesisSpeed: 1.0,
            playbackSpeed: audio.playbackRate,
            cache: response.headers.get("X-ARK-Cache"),
            audioBytes: blob.size
        });

        await audio.play();

        if (id === arkPlaybackID) {
            arkVoiceMessageStatus(
                "ARK Voice | " +
                arkVoicePrefs[language] +
                " | " + speed.toFixed(2) + "x"
            );
        }

    } catch (error) {

        if (id !== arkPlaybackID) return;

        arkStopPlayback();

        // ARK-TRN-0113 - Explicit neural failure
        console.error("[ARK VOICE] Playback failed:", error);

        arkVoiceMessageStatus(
            "Falha neural: " + error.message
        );

    } finally {

        clearTimeout(timeout);

        if (arkAudioRequest === controller) {
            arkAudioRequest = null;
        }
    }
}

function arkRenderVoicePrefs() {

    $("ark-voice-engine").value = arkVoicePrefs.engine;
    $("ark-english-voice").value = arkVoicePrefs.en;
    $("ark-japanese-voice").value = arkVoicePrefs.ja;

    $("ark-voice-speed").value = arkVoicePrefs.speed;
    $("ark-slow-speed").value = arkVoicePrefs.slow;

    $("ark-speed-value").textContent =
        arkVoicePrefs.speed.toFixed(2) + "x";

    $("ark-slow-value").textContent =
        arkVoicePrefs.slow.toFixed(2) + "x";

    $("ark-neural-settings").hidden =
        arkVoicePrefs.engine !== "neural";
}

chrome.storage.local.get(
    ["arkVoicePreferences"],
    ({ arkVoicePreferences: saved }) => {

        if (chrome.runtime.lastError) return;

        if (saved && typeof saved === "object") {

            if (["neural", "windows"].includes(saved.engine)) {
                arkVoicePrefs.engine = saved.engine;
            }

            if (arkEnglishVoices.has(saved.en)) {
                arkVoicePrefs.en = saved.en;
            }

            if (
                Number.isFinite(saved.speed) &&
                saved.speed >= 0.5 &&
                saved.speed <= 1.5
            ) {
                arkVoicePrefs.speed = saved.speed;
            }

            if (
                Number.isFinite(saved.slow) &&
                saved.slow >= 0.5 &&
                saved.slow <= 1
            ) {
                arkVoicePrefs.slow = saved.slow;
            }
        }

        arkRenderVoicePrefs();
    }
);

function arkSaveVoicePrefs() {

    arkVoicePrefs = {
        engine: $("ark-voice-engine").value,
        en: $("ark-english-voice").value,
        ja: "jf_alpha",
        speed: Number($("ark-voice-speed").value),
        slow: Number($("ark-slow-speed").value)
    };

    chrome.storage.local.set({
        arkVoicePreferences: arkVoicePrefs
    }, () => {
        if (chrome.runtime.lastError) {
            $("ark-settings-status").textContent =
                "Falha ao salvar preferencias.";
        }
    });

    arkRenderVoicePrefs();
}

[
    "ark-voice-engine",
    "ark-english-voice",
    "ark-japanese-voice",
    "ark-voice-speed",
    "ark-slow-speed"
].forEach(name => {

    $(name).addEventListener("change", arkSaveVoicePrefs);

});

$("ark-voice-speed").addEventListener("input", () => {
    $("ark-speed-value").textContent =
        Number($("ark-voice-speed").value).toFixed(2) + "x";
});

$("ark-slow-speed").addEventListener("input", () => {
    $("ark-slow-value").textContent =
        Number($("ark-slow-speed").value).toFixed(2) + "x";
});

function arkToggleSettings(open) {

    arkStopPlayback();
    arkCancelVoice();

    $("ark-main-view").hidden = open;
    $("ark-settings-view").hidden = !open;

    $("ark-settings-open").setAttribute(
        "aria-expanded", String(open)
    );

    if (open) {
        arkRenderVoicePrefs();
    }
}

$("ark-settings-open").addEventListener("click", () => {
    arkToggleSettings($("ark-settings-view").hidden);
});

$("ark-settings-back").addEventListener("click", () => {
    arkToggleSettings(false);
});

$("ark-settings-done").addEventListener("click", () => {
    arkSaveVoicePrefs();
    arkToggleSettings(false);
});

$("ark-test-en").addEventListener("click", () => {
    arkSpeak(
        "Hello! I want to improve my English.",
        "en"
    );
});

$("ark-test-ja").addEventListener("click", () => {
    arkSpeak(
        "\u3053\u3093\u306b\u3061\u306f\u3002" +
        "\u65e5\u672c\u8a9e\u3092\u52c9\u5f37" +
        "\u3057\u3066\u3044\u307e\u3059\u3002",
        "ja"
    );
});

[
    "close", "minimize", "swap"
].forEach(name => {
    $(name).addEventListener("click", arkStopPlayback);
});

$("input").addEventListener("input", arkStopPlayback);

sourceSelect.addEventListener("change", arkStopPlayback);
targetSelect.addEventListener("change", arkStopPlayback);

window.addEventListener("pagehide", arkStopPlayback);

arkRenderVoicePrefs();
