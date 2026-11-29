/* =========================================================================
   Operação Casa da Moeda — lógica do front-end (Vanilla JS)

   Responsabilidades deste arquivo:
     1. Gerenciador de som (Web Audio API) — música tensa sintetizada + efeitos.
     2. Comunicação com o servidor Flask via fetch (iniciar, responder, estado).
     3. Cronômetro visual (o tempo "oficial" é sempre o do servidor).
     4. Troca de telas, HUD, feedback e animações.
   ========================================================================= */

(() => {
  "use strict";

  /* =======================================================================
     1. GERENCIADOR DE SOM
     Tudo é sintetizado em tempo real: não depende de nenhum arquivo .mp3.
     ======================================================================= */
  const Som = {
    ctx: null,          // AudioContext (criado no primeiro clique — exigência dos navegadores)
    master: null,       // volume geral (usado para mutar)
    musicaGain: null,   // volume da trilha
    mudo: false,
    tocandoMusica: false,
    agendador: null,
    proximoTempo: 0,
    passo: 0,
    nos: [],            // osciladores contínuos da trilha (drone)

    /** Cria o contexto de áudio na primeira interação do usuário. */
    iniciar() {
      if (this.ctx) {
        if (this.ctx.state === "suspended") this.ctx.resume();
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return; // navegador sem suporte: o jogo funciona em silêncio
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.mudo ? 0 : 0.8;
      this.master.connect(this.ctx.destination);
      this.musicaGain = this.ctx.createGain();
      this.musicaGain.gain.value = 0.32;
      this.musicaGain.connect(this.master);
    },

    /** Liga/desliga todo o áudio. */
    alternarMudo() {
      this.mudo = !this.mudo;
      if (this.master) {
        this.master.gain.setTargetAtTime(this.mudo ? 0 : 0.8, this.ctx.currentTime, 0.05);
      }
      try { localStorage.setItem("casaMoedaMudo", this.mudo ? "1" : "0"); } catch (e) { /* sem storage */ }
      return this.mudo;
    },

    /** Tom simples com envelope (base de quase todos os efeitos). */
    tom({ freq = 440, tipo = "sine", duracao = 0.2, volume = 0.3, inicio = 0, freqFinal = null, destino = null }) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime + inicio;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = tipo;
      osc.frequency.setValueAtTime(freq, t);
      if (freqFinal) osc.frequency.exponentialRampToValueAtTime(freqFinal, t + duracao);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(volume, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + duracao);
      osc.connect(g).connect(destino || this.master);
      osc.start(t);
      osc.stop(t + duracao + 0.05);
    },

    /** Rajada de ruído filtrado (usada no "clack" metálico da trava). */
    ruido({ duracao = 0.08, volume = 0.4, inicio = 0, freq = 3000, q = 4 }) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime + inicio;
      const tamanho = Math.floor(this.ctx.sampleRate * duracao);
      const buffer = this.ctx.createBuffer(1, tamanho, this.ctx.sampleRate);
      const dados = buffer.getChannelData(0);
      for (let i = 0; i < tamanho; i++) dados[i] = (Math.random() * 2 - 1) * (1 - i / tamanho);
      const fonte = this.ctx.createBufferSource();
      fonte.buffer = buffer;
      const filtro = this.ctx.createBiquadFilter();
      filtro.type = "bandpass";
      filtro.frequency.value = freq;
      filtro.Q.value = q;
      const g = this.ctx.createGain();
      g.gain.value = volume;
      fonte.connect(filtro).connect(g).connect(this.master);
      fonte.start(t);
    },

    /* ---------- Efeitos sonoros ---------- */
    clique() {
      this.tom({ freq: 1200, tipo: "square", duracao: 0.05, volume: 0.08 });
    },
    acerto() {
      // trava metálica: dois "clacks" + tom brilhante subindo
      this.ruido({ duracao: 0.06, volume: 0.6, freq: 2500 });
      this.ruido({ duracao: 0.09, volume: 0.7, freq: 1600, inicio: 0.12 });
      this.tom({ freq: 520, freqFinal: 1040, tipo: "triangle", duracao: 0.35, volume: 0.25, inicio: 0.14 });
      this.tom({ freq: 1560, tipo: "sine", duracao: 0.4, volume: 0.12, inicio: 0.3 });
    },
    erro() {
      // alarme curto: dois tons alternados ásperos
      for (let i = 0; i < 4; i++) {
        this.tom({ freq: i % 2 ? 620 : 880, tipo: "sawtooth", duracao: 0.14, volume: 0.18, inicio: i * 0.15 });
      }
    },
    porta() {
      // engrenagens girando + porta pesada abrindo
      for (let i = 0; i < 6; i++) this.ruido({ duracao: 0.04, volume: 0.5, freq: 1800 - i * 120, inicio: i * 0.13 });
      this.tom({ freq: 70, freqFinal: 40, tipo: "sawtooth", duracao: 1.2, volume: 0.25, inicio: 0.9 });
      this.tom({ freq: 392, tipo: "triangle", duracao: 0.5, volume: 0.15, inicio: 1.6 });
      this.tom({ freq: 587, tipo: "triangle", duracao: 0.7, volume: 0.15, inicio: 1.75 });
    },
    vitoria() {
      const notas = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5, 1318.5];
      notas.forEach((f, i) => this.tom({ freq: f, tipo: "triangle", duracao: 0.35, volume: 0.22, inicio: i * 0.14 }));
      this.tom({ freq: 261.63, tipo: "sine", duracao: 1.6, volume: 0.2, inicio: 0 });
    },
    derrota() {
      // sirene descendo + acorde grave
      this.tom({ freq: 900, freqFinal: 180, tipo: "sawtooth", duracao: 1.4, volume: 0.2 });
      this.tom({ freq: 110, tipo: "sawtooth", duracao: 1.8, volume: 0.18, inicio: 0.6 });
      this.tom({ freq: 130.8, tipo: "sawtooth", duracao: 1.8, volume: 0.14, inicio: 0.6 });
    },

    /* ---------- Música de fundo tensa (sintetizada) ----------
       Drone grave contínuo + batida tipo "coração" + arpejo menor em loop.
       Usa um agendador com antecedência ("lookahead") para manter o ritmo estável. */
    iniciarMusica() {
      if (!this.ctx || this.tocandoMusica) return;
      this.tocandoMusica = true;
      const t = this.ctx.currentTime;

      // Drone: duas ondas dente-de-serra levemente desafinadas passando por filtro grave
      const filtro = this.ctx.createBiquadFilter();
      filtro.type = "lowpass";
      filtro.frequency.value = 320;
      const droneGain = this.ctx.createGain();
      droneGain.gain.setValueAtTime(0.0001, t);
      droneGain.gain.exponentialRampToValueAtTime(0.22, t + 2);
      filtro.connect(droneGain).connect(this.musicaGain);
      [55, 55.4, 82.4].forEach((f) => {
        const o = this.ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = f;
        o.connect(filtro);
        o.start();
        this.nos.push(o);
      });
      // LFO abrindo e fechando o filtro (sensação de "respiração")
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      lfo.frequency.value = 0.12;
      lfoGain.gain.value = 140;
      lfo.connect(lfoGain).connect(filtro.frequency);
      lfo.start();
      this.nos.push(lfo);
      this.nos.push({ stop: () => droneGain.disconnect() });

      this.passo = 0;
      this.proximoTempo = this.ctx.currentTime + 0.1;
      this.agendador = setInterval(() => this.agendar(), 50);
    },

    agendar() {
      const BPM = 100;
      const semicolcheia = 60 / BPM / 4;
      // Lá menor: A, C, E, F, E, C, B, G# (tensão do tom harmônico)
      const arpejo = [220, 261.63, 329.63, 349.23, 329.63, 261.63, 246.94, 207.65];
      while (this.proximoTempo < this.ctx.currentTime + 0.2) {
        const t0 = this.proximoTempo - this.ctx.currentTime;
        const p = this.passo % 16;
        // batida de coração nos tempos 1 e "e" do 1
        if (p === 0 || p === 3) {
          this.tom({ freq: 90, freqFinal: 40, tipo: "sine", duracao: 0.25, volume: p === 0 ? 0.55 : 0.35, inicio: t0, destino: this.musicaGain });
        }
        // arpejo discreto a cada colcheia
        if (p % 2 === 0) {
          const nota = arpejo[(this.passo / 2) % arpejo.length | 0];
          this.tom({ freq: nota * 2, tipo: "triangle", duracao: 0.18, volume: 0.07, inicio: t0, destino: this.musicaGain });
        }
        // "tique" de relógio a cada tempo
        if (p % 4 === 0) {
          this.tom({ freq: 3200, tipo: "square", duracao: 0.02, volume: 0.025, inicio: t0, destino: this.musicaGain });
        }
        this.proximoTempo += semicolcheia;
        this.passo++;
      }
    },

    pararMusica() {
      if (!this.tocandoMusica) return;
      clearInterval(this.agendador);
      this.nos.forEach((n) => { try { n.stop(); } catch (e) { /* já parado */ } });
      this.nos = [];
      this.tocandoMusica = false;
    },
  };

  // Recupera a preferência de som salva
  try { Som.mudo = localStorage.getItem("casaMoedaMudo") === "1"; } catch (e) { /* sem storage */ }

  /* =======================================================================
     2. ELEMENTOS DA PÁGINA E ESTADO LOCAL
     ======================================================================= */
  const $ = (id) => document.getElementById(id);
  const el = {
    telas: document.querySelectorAll(".tela"),
    btnSom: $("btn-som"),
    btnIniciar: $("btn-iniciar"),
    btnContinuar: $("btn-continuar"),
    btnReiniciar: $("btn-reiniciar"),
    hudTempo: $("hud-tempo"),
    hudTempoBloco: document.querySelector(".hud-tempo"),
    hudFase: $("hud-fase"),
    hudTotalFases: $("hud-total-fases"),
    hudPinos: $("hud-pinos"),
    hudRastreio: $("hud-rastreio"),
    hudRastreioTxt: $("hud-rastreio-txt"),
    rastreioBloco: document.querySelector(".rastreio"),
    progressoGeral: $("progresso-geral"),
    salaNivel: $("sala-nivel"),
    salaNumero: $("sala-numero"),
    salaNome: $("sala-nome"),
    salaNarrativa: $("sala-narrativa"),
    cartaoQuestao: document.querySelector(".questao"),
    enunciado: $("questao-enunciado"),
    alternativas: $("alternativas"),
    feedback: $("feedback"),
    feedbackTitulo: $("feedback-titulo"),
    feedbackTexto: $("feedback-texto"),
    feedbackDetalhes: $("feedback-detalhes"),
    feedbackResolucao: $("feedback-resolucao"),
    transicaoFaseAntiga: $("transicao-fase-antiga"),
    transicaoProxima: $("transicao-proxima"),
    telaFim: $("tela-fim"),
    fimIcone: $("fim-icone"),
    fimTitulo: $("fim-titulo"),
    fimTexto: $("fim-texto"),
    fimTempo: $("fim-tempo"),
    fimAcertos: $("fim-acertos"),
    fimErros: $("fim-erros"),
    fimFases: $("fim-fases"),
  };

  let estado = null;            // último estado recebido do servidor
  let proximaAcao = null;       // o que o botão "Continuar" deve fazer
  let respondendo = false;      // trava contra clique duplo
  let timer = null;             // setInterval do cronômetro visual
  let fimDoTempo = 0;           // instante (ms, relógio local) em que o tempo acaba

  /* =======================================================================
     3. COMUNICAÇÃO COM O SERVIDOR (fetch)
     ======================================================================= */
  async function api(rota, metodo = "GET", corpo = null) {
    const opcoes = { method: metodo, headers: { "Content-Type": "application/json" }, credentials: "same-origin" };
    if (corpo) opcoes.body = JSON.stringify(corpo);
    const resp = await fetch(rota, opcoes);
    if (!resp.ok) throw new Error(`Erro ${resp.status} em ${rota}`);
    return resp.json();
  }

  /* =======================================================================
     4. TELAS, HUD E CRONÔMETRO
     ======================================================================= */
  function mostrarTela(id) {
    el.telas.forEach((t) => t.classList.toggle("ativa", t.id === id));
    window.scrollTo(0, 0);
  }

  const formatarTempo = (seg) => {
    seg = Math.max(0, Math.ceil(seg));
    return `${String(Math.floor(seg / 60)).padStart(2, "0")}:${String(seg % 60).padStart(2, "0")}`;
  };

  /** Sincroniza o cronômetro local com o tempo informado pelo servidor. */
  function sincronizarTimer(segundosRestantes) {
    fimDoTempo = Date.now() + segundosRestantes * 1000;
    clearInterval(timer);
    atualizarTimer();
    timer = setInterval(atualizarTimer, 250);
  }

  function atualizarTimer() {
    const restante = (fimDoTempo - Date.now()) / 1000;
    el.hudTempo.textContent = formatarTempo(restante);
    el.hudTempoBloco.classList.toggle("alerta", restante <= 60);
    if (restante <= 0) {
      clearInterval(timer);
      tempoEsgotado();
    }
  }

  /** Quando o relógio local zera, confirma com o servidor e encerra. */
  async function tempoEsgotado() {
    try {
      const novo = await api("/api/estado");
      if (novo.status === "jogando") {
        // relógios levemente diferentes: re-sincroniza
        sincronizarTimer(Math.max(1, novo.tempo_restante));
      } else {
        estado = novo;
        mostrarFim();
      }
    } catch (e) {
      console.error(e);
    }
  }

  function atualizarHUD(pinoNovo = false) {
    const info = estado.fase_info;
    el.hudFase.textContent = estado.fase;
    el.hudTotalFases.textContent = estado.total_fases;

    // Pinos da fase atual
    el.hudPinos.innerHTML = "";
    for (let i = 0; i < info.acertos; i++) {
      const pino = document.createElement("span");
      pino.className = "pino";
      if (i < estado.acertos_fase) pino.classList.add("aberto");
      if (pinoNovo && i === estado.acertos_fase - 1) pino.classList.add("recem-aberto");
      el.hudPinos.appendChild(pino);
    }
    el.hudPinos.setAttribute("aria-label", `${estado.acertos_fase} de ${info.acertos} pinos destravados`);

    // Rastreamento policial (erros)
    el.hudRastreio.style.width = `${estado.rastreamento}%`;
    el.hudRastreioTxt.textContent = `${estado.rastreamento}%`;
    el.rastreioBloco.classList.toggle("critico", estado.erros >= estado.max_erros - 1);

    // Barra de progresso geral do cofre (12 acertos)
    el.progressoGeral.style.width = `${(estado.acertos_totais / estado.total_acertos_necessarios) * 100}%`;
  }

  function mostrarSala() {
    const info = estado.fase_info;
    el.salaNivel.textContent = info.nivel;
    el.salaNumero.textContent = estado.fase;
    el.salaNome.textContent = info.nome;
    el.salaNarrativa.textContent = info.narrativa;
  }

  function mostrarQuestao() {
    const q = estado.questao;
    if (!q) return;
    el.feedback.classList.add("oculto");
    el.enunciado.textContent = q.enunciado;
    el.alternativas.innerHTML = "";
    q.alternativas.forEach((texto, i) => {
      const botao = document.createElement("button");
      botao.type = "button";
      botao.className = "alt";
      botao.dataset.valor = texto;
      botao.innerHTML = `<span class="alt-letra">${"ABCD"[i]}</span><span class="alt-texto"></span>`;
      botao.querySelector(".alt-texto").textContent = texto;
      botao.addEventListener("click", () => responder(botao));
      el.alternativas.appendChild(botao);
    });
    // reinicia a animação de entrada
    el.cartaoQuestao.classList.remove("trocando");
    void el.cartaoQuestao.offsetWidth;
    el.cartaoQuestao.classList.add("trocando");
    respondendo = false;
  }

  function renderizarJogo() {
    mostrarTela("tela-jogo");
    atualizarHUD();
    mostrarSala();
    mostrarQuestao();
  }

  /* =======================================================================
     5. FLUXO DO JOGO
     ======================================================================= */
  async function iniciarJogo() {
    Som.iniciar();
    Som.clique();
    el.btnIniciar.disabled = true;
    try {
      estado = await api("/api/iniciar", "POST");
      Som.iniciarMusica();
      sincronizarTimer(estado.tempo_restante);
      renderizarJogo();
    } catch (e) {
      alert("Não foi possível conectar ao servidor. Verifique se o Flask está rodando.");
      console.error(e);
    } finally {
      el.btnIniciar.disabled = false;
    }
  }

  async function responder(botao) {
    if (respondendo) return;
    respondendo = true;
    Som.iniciar();
    Som.clique();
    const botoes = el.alternativas.querySelectorAll(".alt");
    botoes.forEach((b) => (b.disabled = true));

    let r;
    try {
      r = await api("/api/responder", "POST", { resposta: botao.dataset.valor });
    } catch (e) {
      console.error(e);
      botoes.forEach((b) => (b.disabled = false));
      respondendo = false;
      alert("Falha de comunicação com o servidor. Tente novamente.");
      return;
    }

    // Partida já tinha terminado (ex.: tempo acabou no servidor)
    if (r.resultado === "encerrado") {
      estado = r.estado;
      mostrarFim();
      return;
    }

    // Marca alternativas corretas/erradas
    botoes.forEach((b) => {
      if (b.dataset.valor === r.resposta_correta) b.classList.add("correta");
      else if (b === botao) b.classList.add("errada");
      else b.classList.add("apagada");
    });

    estado = r.estado;
    if (estado.status === "jogando") sincronizarTimer(estado.tempo_restante);

    // Feedback
    el.feedback.classList.remove("oculto", "acerto", "erro");
    el.feedbackResolucao.textContent = r.resolucao;

    if (r.acertou) {
      Som.acerto();
      el.feedback.classList.add("acerto");
      el.feedbackTitulo.textContent = "🔓 Pino destravado!";
      el.feedbackDetalhes.open = false;
      if (estado.status === "vitoria") {
        el.feedbackTexto.textContent = "O último pino cedeu… o cofre está abrindo!";
        el.btnContinuar.textContent = "Abrir o cofre";
        proximaAcao = mostrarFim;
      } else if (r.fase_concluida) {
        // fase anterior = fase atual - 1 (o servidor já avançou)
        atualizarHUDFaseConcluida();
        el.feedbackTexto.textContent = "Todos os pinos desta camada foram destravados!";
        el.btnContinuar.textContent = "Abrir a porta";
        proximaAcao = transicaoDeFase;
      } else {
        atualizarHUD(true);
        el.feedbackTexto.textContent = `Faltam ${estado.fase_info.acertos - estado.acertos_fase} pino(s) nesta camada.`;
        el.btnContinuar.textContent = "Próximo enigma";
        proximaAcao = mostrarQuestao;
      }
    } else {
      Som.erro();
      document.body.classList.remove("flash-erro");
      void document.body.offsetWidth;
      document.body.classList.add("flash-erro");
      if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
      el.feedback.classList.add("erro");
      el.feedbackTitulo.textContent = "🚨 Alarme! Resposta incorreta";
      el.feedbackTexto.textContent = `A resposta certa era ${r.resposta_correta}. Seus pinos foram mantidos, mas o rastreamento subiu para ${estado.rastreamento}%.`;
      el.feedbackDetalhes.open = true; // no erro, a resolução já aparece aberta
      atualizarHUD();
      if (estado.status === "derrota") {
        el.btnContinuar.textContent = "Ver resultado";
        proximaAcao = mostrarFim;
      } else {
        el.btnContinuar.textContent = "Nova questão";
        proximaAcao = mostrarQuestao;
      }
    }

    el.feedback.scrollIntoView({ behavior: "smooth", block: "start" });
    el.btnContinuar.focus({ preventScroll: true });
  }

  /** Ao concluir uma fase, mostra todos os pinos da fase anterior abertos. */
  function atualizarHUDFaseConcluida() {
    el.hudPinos.querySelectorAll(".pino").forEach((p) => p.classList.add("aberto"));
    const ultimo = el.hudPinos.lastElementChild;
    if (ultimo) ultimo.classList.add("recem-aberto");
    el.progressoGeral.style.width = `${(estado.acertos_totais / estado.total_acertos_necessarios) * 100}%`;
  }

  function transicaoDeFase() {
    el.transicaoFaseAntiga.textContent = estado.fase - 1;
    el.transicaoProxima.textContent = estado.fase_info.nome;
    mostrarTela("tela-transicao");
    Som.porta();
    setTimeout(renderizarJogo, 2800);
  }

  function mostrarFim() {
    clearInterval(timer);
    Som.pararMusica();
    const venceu = estado.status === "vitoria";
    el.telaFim.classList.toggle("vitoria", venceu);
    el.telaFim.classList.toggle("derrota", !venceu);

    if (venceu) {
      Som.vitoria();
      el.fimIcone.textContent = "🏆";
      el.fimTitulo.textContent = "Cofre aberto!";
      el.fimTexto.textContent = "Vocês destravaram as 5 camadas e escaparam com o ouro antes da polícia chegar. Bella ciao!";
    } else {
      Som.derrota();
      el.fimIcone.textContent = "🚔";
      el.fimTitulo.textContent = "Vocês foram pegos!";
      el.fimTexto.textContent = estado.motivo === "tempo"
        ? "O cronômetro zerou e a polícia cercou o Banco Central."
        : "O rastreamento policial chegou a 100%. A localização da equipe foi descoberta.";
    }

    // Camadas destravadas: fases anteriores à atual (ou todas, em caso de vitória)
    const camadas = venceu ? estado.total_fases : estado.fase - 1;
    el.fimTempo.textContent = formatarTempo(estado.tempo_restante);
    el.fimAcertos.textContent = `${estado.acertos_totais}/${estado.total_acertos_necessarios}`;
    el.fimErros.textContent = `${estado.erros}/${estado.max_erros}`;
    el.fimFases.textContent = `${camadas}/${estado.total_fases}`;
    mostrarTela("tela-fim");
  }

  async function reiniciar() {
    Som.iniciar();
    Som.clique();
    clearInterval(timer);
    Som.pararMusica();
    try { await api("/api/reiniciar", "POST"); } catch (e) { console.error(e); }
    estado = null;
    mostrarTela("tela-inicio");
  }

  /* =======================================================================
     6. EVENTOS
     ======================================================================= */
  function atualizarBotaoSom() {
    el.btnSom.classList.toggle("mudo", Som.mudo);
    el.btnSom.querySelector(".icone-som").textContent = Som.mudo ? "🔇" : "🔊";
    el.btnSom.setAttribute("aria-label", Som.mudo ? "Ligar som" : "Desligar som");
  }

  el.btnSom.addEventListener("click", () => {
    Som.iniciar();
    Som.alternarMudo();
    atualizarBotaoSom();
    if (!Som.mudo) Som.clique();
  });
  el.btnIniciar.addEventListener("click", iniciarJogo);
  el.btnReiniciar.addEventListener("click", reiniciar);
  el.btnContinuar.addEventListener("click", () => {
    Som.clique();
    const acao = proximaAcao;
    proximaAcao = null;
    if (acao) acao();
  });

  // Atalhos de teclado no computador: 1-4 ou A-D escolhem a alternativa
  document.addEventListener("keydown", (ev) => {
    if (!$("tela-jogo").classList.contains("ativa") || respondendo) return;
    const mapa = { 1: 0, 2: 1, 3: 2, 4: 3, a: 0, b: 1, c: 2, d: 3 };
    const idx = mapa[ev.key.toLowerCase()];
    if (idx === undefined) return;
    const botao = el.alternativas.querySelectorAll(".alt")[idx];
    if (botao && !botao.disabled) botao.click();
  });

  /** Se a página for recarregada no meio da partida, retoma de onde parou. */
  async function retomar() {
    atualizarBotaoSom();
    try {
      const atual = await api("/api/estado");
      if (atual.status === "jogando") {
        estado = atual;
        sincronizarTimer(estado.tempo_restante);
        renderizarJogo();
        // a música só pode começar após um toque do usuário
        document.addEventListener("pointerdown", function primeiraInteracao() {
          Som.iniciar();
          Som.iniciarMusica();
          document.removeEventListener("pointerdown", primeiraInteracao);
        });
      } else if (atual.status === "vitoria" || atual.status === "derrota") {
        estado = atual;
        mostrarFim();
      }
    } catch (e) {
      console.error(e);
    }
  }

  retomar();
})();
