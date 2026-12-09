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
  vi: "Tiếng Việt",
  ko: "한국어",
  zh: "中文",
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

$("translate").onclick = async () => {
  const text = $("input").value.trim();

  if (!text) return;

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
          $("output").textContent =
            "Baixando modelo: " +
            Math.round(event.loaded * 100) + "%";
        });
      }
    });

    const translated = await translator.translate(text);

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
let arkBaseSession = null;

function arkCancelContext() {
  const job = arkContextJob;
  arkContextJob = null;

  if (job) {
    job.controller.abort();
  }
}

function arkContextStatus(job, message) {
  if (
    arkContextJob === job &&
    !job.controller.signal.aborted
  ) {
    $("context").textContent = message;
  }
}

async function arkContextTask(task, signal, dispose) {
  signal.throwIfAborted();

  let onAbort;

  try {
    const cancellation = new Promise((_, reject) => {
      onAbort = () => reject(
        new DOMException("Cancelado", "AbortError")
      );

      signal.addEventListener(
        "abort", onAbort, { once: true }
      );
    });

    const operation = Promise.resolve()
      .then(() => task())
      .then(result => {
        if (signal.aborted) {
          dispose?.(result);
          signal.throwIfAborted();
        }

        return result;
      });

    return await Promise.race([
      operation,
      cancellation
    ]);

  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

async function translateContext(text, source, target, signal) {
  if (source === target) return text;

  let engine;

  try {
    engine = await arkContextTask(
      () => Translator.create({
        sourceLanguage: source,
        targetLanguage: target
      }),
      signal,
      result => result.destroy()
    );

    return await arkContextTask(
      () => engine.translate(text),
      signal
    );

  } finally {
    try {
      engine?.destroy();
    } catch {}
  }
}

let arkInitPromise = null;
let arkInitController = null;

function arkInitStatus(message) {
  if (arkContextJob) {
    arkContextStatus(arkContextJob, message);
  }
}

async function getContextSession(job) {
  if (arkBaseSession) {
    return arkBaseSession;
  }

  if (!("LanguageModel" in self)) {
    throw new Error("API de IA indisponivel.");
  }

  if (!arkInitPromise) {
    const controller = new AbortController();

    arkInitController = controller;

    arkInitPromise = (async () => {
      const options = {
        expectedInputs: [
          { type: "text", languages: ["en"] }
        ],
        expectedOutputs: [
          { type: "text", languages: ["en"] }
        ]
      };

      const availability = await LanguageModel.availability(options);

      console.info(
        "[ARK AI] Availability:",
        availability
      );

      if (availability === "unavailable") {
        throw new Error("Gemini Nano indisponivel.");
      }

      if (
        availability === "downloadable" ||
        availability === "downloading"
      ) {
        arkInitStatus("Baixando modelo de IA...");
      } else {
        arkInitStatus("Carregando modelo de IA...");
      }

      const session = await LanguageModel.create({
        ...options,
        signal: controller.signal,
        initialPrompts: [
          {
            role: "system",
            content: "You are a concise language tutor. Explain natural meaning, idioms and usage in simple English. Maximum 25 words."
          }
        ],
        monitor(monitor) {
          monitor.addEventListener(
            "downloadprogress",
            event => {
              const progress = Math.round(
                event.loaded * 100
              );

              arkInitStatus(
                "Preparando modelo: " +
                progress + "%"
              );

              console.info(
                "[ARK AI] Progress:",
                progress
              );
            }
          );
        }
      });

      if (controller.signal.aborted) {
        session.destroy();
        throw new Error("Inicializacao cancelada.");
      }

      arkBaseSession = session;

      console.info("[ARK AI] Model ready");

      return session;

    })().catch(error => {
      console.error(
        "[ARK AI] Initialization:",
        error
      );

      throw error;

    }).finally(() => {
      arkInitPromise = null;
      arkInitController = null;
    });
  }

  return await arkContextTask(
    () => arkInitPromise,
    job.controller.signal
  );
}

window.addEventListener("pagehide", () => {
  arkInitController?.abort();
});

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

  let session;

  const timer = setTimeout(() => {
    arkContextStatus(
      job,
      "A IA demorou demais. Voce pode traduzir novamente."
    );

    job.controller.abort();
  }, 45000);

  try {
    arkContextStatus(
      job, "Analisando significado..."
    );

    const base = await getContextSession(job);

    session = await arkContextTask(
      () => base.clone({ signal }),
      signal,
      result => result.destroy()
    );

    const english = await translateContext(
      text, source, "en", signal
    );

    arkContextStatus(
      job, "Interpretando expressao..."
    );

    const explanation = await arkContextTask(
      () => session.prompt(
        "Explain this expression: " +
        JSON.stringify(english),
        { signal }
      ),
      signal
    );

    const result = await translateContext(
      explanation, "en", target, signal
    );

    signal.throwIfAborted();

    if (arkContextCache.size >= 200) {
      arkContextCache.delete(
        arkContextCache.keys().next().value
      );
    }

    arkContextCache.set(key, result);

    arkContextStatus(job, result);

  } catch (error) {
    if (!signal.aborted) {
      arkContextStatus(
        job,
        "IA: " + (error.message || "Erro desconhecido.")
      );

      if (arkContextJob === job) {
        try {
          arkBaseSession?.destroy();
        } catch {}

        arkBaseSession = null;
      }
    }

  } finally {
    clearTimeout(timer);

    try {
      session?.destroy();
    } catch {}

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

window.addEventListener("pagehide", () => {
  arkCancelContext();

  try {
    arkBaseSession?.destroy();
  } catch {}

  arkBaseSession = null;
});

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

function arkSpeak(text, language, rate = 1) {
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





