// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The outline of a project and what is done with it. Every module can be imported by its path
// (`openspecs-project/nodes`).
export { NotEmpty, NotFound, OutlineError, TooDeep, type OutlineCode, type OutlineReason } from './errors.ts';
export { isLotKey, OUTLINE_KEYS, parseOutline, writeOutline, type Lot, type Outline, type OutlineFormat, type ProjectNode, type Tree } from './outline.ts';
export {
  MAX_DEPTH, findNode, flatNodes, level1Refusal, locate, lotArticles, nodeAt, nodeKey, parseNodeKey, updateAt, type FlatNode, type NodeRef,
} from './nodes.ts';
export { addLot, addSection, moveArticle, nextLotKey, removeLot, removeNode, renameLot, renameNode } from './ops.ts';
export { computeNumbers, manualNumbers } from './numbers.ts';
export {
  articleFileLang, indexArticles, isMisnamed, projectWarnings, type ArticleEntry, type ArticleFile, type ArticleIndex, type ProjectWarning,
} from './index-articles.ts';
export {
  ArticleFormatError, assertReadFormat, baseEntries, cutFrontMatter, isKeyOf, isReadFormat, KNOWN_KEYS, LINK_KEYS, relink, setMeta, setNumber,
  setProjectLot, setTitle, SPEC_FORMAT, writeFrontMatter,
} from './meta.ts';
export { languageFile } from './names.ts';
export { readScheme } from './scheme.ts';
export {
  copyPlan, findSource, greyKeys, libraryCodes, nearestAncestor, placeNode, planCounts, textCounts, toggleTick,
  type CopyItem, type CopyMode, type LibraryArticle, type Placement, type Section, type SourceNode, type SourceText,
} from './copy.ts';
export {
  addReferences, appendArticle, articleCopy, citedReferences, imageName, imagePath, linksLeft, projectFileName, ReferencesError, relinkImages,
} from './copy-article.ts';
export { pairArticles, pairFor, type Link, type SideArticle } from './pairing.ts';
export { pairBlocks, readRejected, reportMarkdown, STATUSES, threeWay, type Change, type ChangeStatus } from './compare.ts';
export { issue, LEVELS, type Issue, type IssueCode, type IssueLevel } from './issues.ts';
export {
  checkQuantities, isQuantityFile, knownPosts, labelKey, latestFiles, latestQuantities, letterPlace, POST_COLUMNS, QUANTITY_HEADER, QuantityFileError, readQuantityFile, relabelledPosts, whyExcluded,
  type KnownPost, type PostProblem, type ProjectIssue, type QtyLine,
} from './quantities.ts';
export { compareAnswers, copyAnswers, numbersIn, type AnswerDiff } from './languages.ts';
export { projectChecks } from './checks.ts';
export { outlineIssues } from './outline-issues.ts';
