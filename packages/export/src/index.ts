// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Articles, or a whole project, to Word: build the document, then write it into a template. A project to Excel:
// its bill of quantities, then a layout. Every other module can be imported by its path (`openspecs-export/template/fields`).
export { articleBlocks, buildDocument, openMarks, type ArticleInput, type DocBlock, type DocumentInput, type Entry, type ExportDoc, type OpenMarks } from './render/document.ts';
export { projectDocument, projectDocumentSteps, projectMarks, type ProjectInput } from './render/project.ts';
export { OpenMarkError, renderArticle, type TitleOwner } from './render/article.ts';
export { isUnsettled, textDiffers, type TextDiffers } from './measure-text.ts';
export { billOfQuantities, type Bill, type BillRow } from './bill.ts';
export { EPROCUREMENT_HEADER, eprocurementRows, eprocurementXlsx } from './export/eprocurement.ts';
export { CellTooLong, writeSheet } from './export/xlsx.ts';
export { writeDocx, type Image } from './export/docx.ts';
export { readImage } from './export/image.ts';
export { checkTemplate, type TemplateIssue, type TemplateRefusal } from './template/check.ts';
export type { Block, Frame, Gap, Run } from 'openspecs-core/render/types';
export type { Codes } from 'openspecs-core/office';
