// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Articles to Word: build the document, then write it into a template.
export { buildDocument, openMarks, type DocBlock, type DocumentInput, type Entry, type ExportDoc, type OpenMarks } from './render/document.ts';
export { OpenMarkError, type TitleOwner } from './render/article.ts';
export { writeDocx, type Image } from './export/docx.ts';
export { readImage } from './export/image.ts';
export { checkTemplate, type TemplateIssue, type TemplateRefusal } from './template/check.ts';
export type { Block, Frame, Gap, Run } from 'openspecs-core/render/types';
export type { Codes } from 'openspecs-core/office';
