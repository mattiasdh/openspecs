---
id: cctb:147355
scheme: CCTB
edition: '01.13'
code: 31.12.2
parent: '31.12'
title: Pente de démonstration en béton allégé
kind: article
lang: fr
main_lang: fr
source:
  doca_node: '147355'
measure:
- unit: m2
  nature: QF
  code: Surface nette de la toiture à isoler, sans déduction des ouvertures inférieures à 1 m2
- when: v2
  unit: m3
  nature: QF
  code: Volume net de béton léger
classifications:
- system: SfB
  code: (27)
- system: bSDD-CCTB
  code: 31.12.2
  uri: https://identifier.buildingsmart.org/uri/bw/CCTB/01.10/class/31.12.2
x-totem:
  element: toiture
---

## Description {#scope}

Il s'agit de la fourniture et de la pose d'un béton de pente isolant. ^b1

## Localisation {#location}

Sur les toitures plates, sous l'isolation et l'étanchéité. ^b13

## Matériaux {#materials}

### Caractéristiques générales {#materials.general}

La nature des agrégats légers est {choice#c1: o1=argile expansée* | o2=chanvre | o3=billes de polystyrène}. ^b2

:::variant#v1 label="Argile expansée" default

Le béton léger à base d'argile expansée répond à la classe {choice#c2: o1=LAC 2* | o2=LAC 4 | o3=LAC 6}. ^b5

Les granulats sont conformes à {ref#NBN-EN-13055}. ^b7

:::

:::variant#v2 label="Chanvre"

La masse volumique sèche est de {choice#c3: o1=250 | o2=500* | o3=750} kg/m³. ^b6

:::

### Prescriptions complémentaires {#materials.extra}

- {prop#p3: Conductivité thermique | op=<= | value=0.25 | unit=W/(m.K) | std=NBN EN 12667} ^b10
- {prop#p4: Réaction au feu | std=NBN EN 13501-1 | o1=A1* | o2=A2-s1,d0 | o3=B-s1,d0} ^b11
- {prop#p5: Épaisseur minimale | unit=mm | fill} ^b12

| Classe | Résistance au feu |
|---|---|
| A | R 15 / R 30 |

^b14

![Coupe type](img/31-12-2-coupe.png) ^b15

## Exécution / mise en œuvre {#execution}

L'épaisseur minimale est de {fill#f1: épaisseur minimale | unit=mm}, conformément à {prop#p3} et à [[CCTB 31.12.2^b2]]. ^b3

Les accolades littérales \{x\} restent du texte. ^b4

:::optional#x1

Coordination avec les travaux électriques : les gaines sont posées avant le coulage. ^b9

:::

## Mesurage {#measure}

Unité de mesure : m², surface nette. ^b8

## Aide (non imprimée) {#help .noprint}

Choisir la variante selon la charge admissible de la toiture. ^b16
