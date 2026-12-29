---
spec_format: '1.0'
id: cctb:147355
scheme: CCTB
edition: '01.13'
code: 31.12.2
parent: '31.12'
title: Pente de démonstration en béton allégé
kind: article
lang: fr
main_lang: fr
project: DEMO
project_lot: lot-01
project_number: 4.2.3
project_status: draft
base_scheme: CCTB
base_edition: '01.13'
base_code: 31.12.2
base_id: cctb:147355
base_commit: 8f2c1e4
---

## Description {#scope}

Il s'agit de la fourniture et de la pose d'un béton de pente isolant. ^b1

## Matériaux {#materials}

### Caractéristiques générales {#materials.general}

La nature des agrégats légers est {choice#c1 sel=o3: o1=argile expansée* | o2=chanvre | o3+=granulats de liège}. ^b2

:::variant#v1 label="Argile expansée" default

Le béton léger à base d'argile expansée répond à la classe {choice#c2: o1=LAC 2* | o2=LAC 4 | o3=LAC 6}. ^b5

:::

:::variant#v2 label="Chanvre"

La masse volumique sèche est de {choice#c3: o1=250 | o2=500* | o3=750} kg/m³. ^b6

:::

:::variant#v3+ label="Granulats de liège" sel

Les granulats de liège sont expansés et non traités. ^b17

:::

### Prescriptions complémentaires {#materials.extra}

- {prop#p3: Conductivité thermique | op=<= | value=0.25 | unit=W/(m.K) | std=NBN EN 12667} ^b10
- {prop#p4 sel=o2: Réaction au feu | std=NBN EN 13501-1 | o1=A1* | o2=A2-s1,d0 | o3=B-s1,d0} ^b11
- {prop#p5=50: Épaisseur minimale | unit=mm | fill} ^b12

## Exécution / mise en œuvre {#execution}

L'épaisseur minimale est de {fill#f1=40: épaisseur minimale | unit=mm}. ^b3

:::optional#x1 keep

Coordination avec les travaux électriques : les gaines sont posées avant le coulage. ^b9

:::

:::optional#x2 drop

Les remontées sont traitées par un relevé en béton léger. ^b18

:::

## Mesurage {#measure}

- {measure#m1: Surface nette de la toiture à isoler | unit=m2 | nature=QF} ^b19

## Aide (non imprimée) {#help .noprint}

Choisir la variante selon la charge admissible de la toiture. ^b16
