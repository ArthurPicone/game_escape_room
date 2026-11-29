"""
Operação Casa da Moeda — Escape Room de Análise Combinatória
=============================================================

Servidor Flask responsável por:
  * servir a interface (templates/index.html);
  * guardar o estado da partida na sessão do jogador (cookie assinado);
  * sortear questões SEM repetição dentro da mesma partida;
  * validar as respostas (o gabarito nunca é enviado ao navegador);
  * controlar o cronômetro geral de 15 minutos e o limite de 5 erros.

Rotas da API (todas respondem JSON):
  POST /api/iniciar    -> começa uma nova partida e devolve a 1ª questão
  GET  /api/estado     -> devolve o estado atual (usado ao recarregar a página
                          ou quando o cronômetro do navegador chega a zero)
  POST /api/responder  -> recebe {"resposta": "<texto da alternativa>"}
  POST /api/reiniciar  -> apaga a partida ("Jogar Novamente")
"""

import json
import os
import random
import time

from flask import Flask, jsonify, render_template, request, session

# --------------------------------------------------------------------------
# Configuração
# --------------------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.abspath(__file__))

app = Flask(__name__)
# Em produção defina a variável de ambiente SECRET_KEY (veja o README).
app.secret_key = os.environ.get("SECRET_KEY", "troque-esta-chave-em-producao")

TEMPO_TOTAL = 15 * 60   # cronômetro geral: 15 minutos (em segundos)
MAX_ERROS = 5           # 5 erros = 100% de rastreamento policial = derrota

# Regras das 5 fases (número de acertos exigidos em cada uma)
FASES = {
    1: {"nome": "Portão de Acesso Externo", "nivel": "Fácil", "acertos": 1,
        "narrativa": "Vocês estão diante do portão de serviço do Banco Central. "
                     "Um painel antigo controla a fechadura. O alarme silencioso já "
                     "foi disparado: cada segundo conta."},
    2: {"nome": "Hall dos Detectores de Laser", "nivel": "Básico", "acertos": 2,
        "narrativa": "Um corredor cruzado por feixes vermelhos. O sistema de lasers "
                     "só desliga com códigos embaralhados — anagramas e sequências."},
    3: {"nome": "Sala de Servidores de Segurança", "nivel": "Intermediário", "acertos": 2,
        "narrativa": "Racks piscando, ventoinhas zumbindo. Para apagar as câmeras é "
                     "preciso quebrar senhas onde a ORDEM importa."},
    4: {"nome": "Antecâmara Blindada", "nivel": "Avançado", "acertos": 3,
        "narrativa": "Paredes de aço e uma porta de 20 toneladas. Agora é preciso "
                     "escolher grupos, chaves e ferramentas — aqui a ordem NÃO importa."},
    5: {"nome": "O Cofre Principal", "nivel": "Difícil", "acertos": 4,
        "narrativa": "O ouro está do outro lado. O cofre combina todas as defesas "
                     "anteriores com restrições extras. Última camada. Sem margem para erro."},
}
TOTAL_FASES = len(FASES)
TOTAL_ACERTOS = sum(f["acertos"] for f in FASES.values())  # 12


def carregar_questoes():
    """Lê o questoes.json e organiza as questões por fase."""
    with open(os.path.join(BASE_DIR, "questoes.json"), encoding="utf-8") as arq:
        lista = json.load(arq)
    por_id = {q["id"]: q for q in lista}
    por_fase = {}
    for q in lista:
        por_fase.setdefault(q["fase"], []).append(q["id"])
    return por_id, por_fase


QUESTOES, IDS_POR_FASE = carregar_questoes()


# --------------------------------------------------------------------------
# Funções auxiliares da partida
# --------------------------------------------------------------------------
def tempo_restante(partida):
    """Segundos que faltam no cronômetro (calculado no servidor, à prova de trapaça)."""
    decorrido = time.time() - partida["inicio"]
    return max(0, int(round(TEMPO_TOTAL - decorrido)))


def sortear_questao(partida):
    """Sorteia uma questão inédita da fase atual e a registra como usada.

    Devolve o id sorteado ou None se não houver mais questões na fase
    (não acontece com 10 questões por fase e no máximo 4 erros + 4 acertos).
    """
    disponiveis = [i for i in IDS_POR_FASE[partida["fase"]] if i not in partida["usadas"]]
    if not disponiveis:
        return None
    escolhida = random.choice(disponiveis)
    partida["usadas"].append(escolhida)
    partida["questao_atual"] = escolhida
    return escolhida


def questao_publica(qid):
    """Dados da questão que podem ir ao navegador (SEM o gabarito)."""
    q = QUESTOES[qid]
    alternativas = q["alternativas"][:]
    random.shuffle(alternativas)  # a ordem das alternativas muda a cada sorteio
    return {"id": q["id"], "fase": q["fase"], "nivel": q["nivel"],
            "enunciado": q["enunciado"], "alternativas": alternativas}


def encerrar(partida, status, motivo):
    partida["status"] = status
    partida["motivo"] = motivo
    partida["tempo_final"] = tempo_restante(partida)  # congela o relógio no fim
    partida["questao_atual"] = None


def montar_estado(partida, incluir_questao=True):
    """Resumo do estado enviado ao front-end."""
    fase = partida["fase"]
    estado = {
        "status": partida["status"],                 # jogando | vitoria | derrota
        "motivo": partida.get("motivo"),
        "fase": fase,
        "total_fases": TOTAL_FASES,
        "fase_info": {k: FASES[fase][k] for k in ("nome", "nivel", "acertos", "narrativa")},
        "acertos_fase": partida["acertos_fase"],
        "acertos_totais": partida["acertos_totais"],
        "total_acertos_necessarios": TOTAL_ACERTOS,
        "erros": partida["erros"],
        "max_erros": MAX_ERROS,
        "rastreamento": round(partida["erros"] / MAX_ERROS * 100),
        "tempo_restante": tempo_restante(partida) if partida["status"] == "jogando"
                          else partida.get("tempo_final", 0),
        "tempo_total": TEMPO_TOTAL,
        "respondidas": partida["acertos_totais"] + partida["erros"],
    }
    if incluir_questao and partida["status"] == "jogando" and partida["questao_atual"]:
        estado["questao"] = questao_publica(partida["questao_atual"])
    return estado


def verificar_tempo(partida):
    """Se o cronômetro zerou, encerra a partida com derrota."""
    if partida["status"] == "jogando" and tempo_restante(partida) <= 0:
        encerrar(partida, "derrota", "tempo")
        return True
    return False


# --------------------------------------------------------------------------
# Rotas
# --------------------------------------------------------------------------
@app.route("/")
def index():
    return render_template("index.html")


@app.post("/api/iniciar")
def iniciar():
    partida = {
        "inicio": time.time(),
        "status": "jogando",
        "fase": 1,
        "acertos_fase": 0,
        "acertos_totais": 0,
        "erros": 0,
        "usadas": [],
        "questao_atual": None,
    }
    sortear_questao(partida)
    session["partida"] = partida
    return jsonify(montar_estado(partida))


@app.get("/api/estado")
def estado():
    partida = session.get("partida")
    if not partida:
        return jsonify({"status": "sem_partida"})
    verificar_tempo(partida)
    session["partida"] = partida
    return jsonify(montar_estado(partida))


@app.post("/api/responder")
def responder():
    partida = session.get("partida")
    if not partida:
        return jsonify({"erro": "Nenhuma partida em andamento."}), 400

    # Partida já encerrada (ou o tempo acabou antes da resposta chegar)
    if partida["status"] != "jogando" or verificar_tempo(partida):
        session["partida"] = partida
        return jsonify({"resultado": "encerrado", "estado": montar_estado(partida)})

    dados = request.get_json(silent=True) or {}
    resposta = str(dados.get("resposta", "")).strip()
    qid = partida["questao_atual"]
    questao = QUESTOES[qid]
    acertou = resposta == questao["resposta_correta"]

    retorno = {
        "acertou": acertou,
        "resposta_correta": questao["resposta_correta"],
        "resolucao": questao["resolucao_detalhada"],
        "fase_concluida": False,
    }

    if acertou:
        partida["acertos_fase"] += 1
        partida["acertos_totais"] += 1
        if partida["acertos_fase"] >= FASES[partida["fase"]]["acertos"]:
            # Fase concluída
            retorno["fase_concluida"] = True
            if partida["fase"] == TOTAL_FASES:
                encerrar(partida, "vitoria", "cofre_aberto")
            else:
                partida["fase"] += 1
                partida["acertos_fase"] = 0
                sortear_questao(partida)
        else:
            sortear_questao(partida)
    else:
        # Erro: mantém os acertos da fase, aumenta o rastreamento e troca a questão
        partida["erros"] += 1
        if partida["erros"] >= MAX_ERROS:
            encerrar(partida, "derrota", "rastreado")
        elif sortear_questao(partida) is None:
            # Segurança extra: banco da fase esgotado (não deveria ocorrer)
            encerrar(partida, "derrota", "rastreado")

    session["partida"] = partida
    retorno["estado"] = montar_estado(partida)
    return jsonify(retorno)


@app.post("/api/reiniciar")
def reiniciar():
    session.pop("partida", None)
    return jsonify({"status": "sem_partida"})


if __name__ == "__main__":
    # debug=True apenas para desenvolvimento local
    porta = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=porta, debug=True)
