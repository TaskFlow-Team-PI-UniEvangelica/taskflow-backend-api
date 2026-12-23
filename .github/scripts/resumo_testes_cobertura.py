"""Resumo dos testes (Surefire) e da cobertura (JaCoCo) em Markdown.

Uso: python3 .github/scripts/resumo_testes_cobertura.py [pasta-target]
No CI, a saída vai para o resumo do job ($GITHUB_STEP_SUMMARY).
"""
import csv
import glob
import os
import sys
import xml.etree.ElementTree as ET

TARGET = sys.argv[1] if len(sys.argv) > 1 else "target"
# Teste de integração fora do pacote integration/ (sobe o contexto completo contra PostgreSQL real)
INTEGRACAO_FORA_DO_PACOTE = {"unievangelica.taskflow.api.ApiTaskflowApplicationTests"}

totais = {"Unitários": [0, 0, 0, 0], "Integração": [0, 0, 0, 0]}  # testes, falhas, erros, ignorados
for arquivo in glob.glob(os.path.join(TARGET, "surefire-reports", "TEST-*.xml")):
    suite = ET.parse(arquivo).getroot()
    nome = suite.get("name", "")
    tipo = "Integração" if ".integration." in nome or nome in INTEGRACAO_FORA_DO_PACOTE else "Unitários"
    for i, campo in enumerate(("tests", "failures", "errors", "skipped")):
        totais[tipo][i] += int(suite.get(campo, 0))

linhas = ["## Testes e cobertura do backend", "", "| Tipo | Testes | Falhas | Erros | Ignorados |", "|---|---|---|---|---|"]
soma = [0, 0, 0, 0]
for tipo, valores in totais.items():
    linhas.append(f"| {tipo} | " + " | ".join(map(str, valores)) + " |")
    soma = [a + b for a, b in zip(soma, valores)]
linhas.append("| **Total** | " + " | ".join(f"**{v}**" for v in soma) + " |")

csv_jacoco = os.path.join(TARGET, "site", "jacoco", "jacoco.csv")
if os.path.exists(csv_jacoco):
    with open(csv_jacoco, newline="") as f:
        classes = list(csv.DictReader(f))
    linhas += ["", "| Cobertura (JaCoCo) | Cobertos | Total | Percentual |", "|---|---|---|---|"]
    for rotulo, contador in (("Linhas", "LINE"), ("Ramos", "BRANCH")):
        cobertos = sum(int(c[f"{contador}_COVERED"]) for c in classes)
        total = cobertos + sum(int(c[f"{contador}_MISSED"]) for c in classes)
        percentual = f"{100 * cobertos / total:.1f}%" if total else "-"
        linhas.append(f"| {rotulo} | {cobertos} | {total} | {percentual} |")
else:
    linhas += ["", "_Relatório do JaCoCo não encontrado (a execução parou antes do `verify`)._"]

print("\n".join(linhas))
