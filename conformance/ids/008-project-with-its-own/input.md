---
spec_format: '1.0'
id: aa:1
scheme: AA
edition: '1'
code: '1'
title: Dalle
lang: fr
main_lang: fr
project: P1
project_lot: lot-01
---

## Matériaux {#materials}

{choice#c1: o1=laine | o2=liège} de {fill#f2: épaisseur | unit=mm}, {prop#p7: Conductivité | value=0.04}. ^b1

:::variant#v1 label="Laine" default

Laine. ^b2

:::

:::variant#v2 label="Liège"

Liège. ^b3

:::

:::optional#x1

Primaire. ^b4

:::

:::variant#pv2+ label="Chanvre"

Chanvre {choice#pc1: o1=en vrac | o2=en panneaux}, {++{fill#pf4: densité | unit=kg}++}, {prop#pp1: Classe | value=E}. ^p1

:::

Nouvelle.
