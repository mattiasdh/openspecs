// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2027 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// ElementSpecs: which article of a project describes which elements of a model. Every module can be imported by
// its path (`elementspecs/file`).
export { ElementListError, ElementsError, type ElementsCode } from './errors.ts';
export { parseElements, type Conditions, type Elements, type Limit, type Link, type Model, type Property, type UnreadKey } from './file.ts';
export { bringRules, type Brought } from './bring.ts';
export { readElementList, type ModelElement, type Part } from './list.ts';
export { answerOf, articleDoc, compareAnswer, type Answer, type Verdict } from './article.ts';
export { matchElements, type Match, type Reach } from './match.ts';
export { BUILT_IN, fold, KINDS, matchesText, spelled, valueOf, type Kind, type PropertyValue } from './values.ts';
export { subPosts, type PostWords, type SubPost } from './posts.ts';
export { checkElements, type ElementIssue, type ProjectArticle } from './checks.ts';
export { compareModel, type CompareOptions, type Comparison, type ElementRef, type Report, type ReportKind } from './report.ts';
export { elementTypes, type Described, type ElementType, type Layer, type MakeUp, type State } from './types.ts';
