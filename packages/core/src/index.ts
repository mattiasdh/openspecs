// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Mattias D'Hooghe (architectesassoc+)
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The usual way in: an article to its model and back, and what stands in its text. Every other
// module can be imported by its path (`openspecs-core/notation/script`).
export { splitFrontMatter } from './frontmatter.ts';
export { ArticleMetaError, readFrontMatter } from './meta.ts';
export { readableError, readError, type ReadError } from './readable.ts';
export { ArticleError, parseBlocks, parseTree, type ArticleTree, type RawBlock } from './model/blocks.ts';
export { allBlocks, parseDoc, writeDoc, type Doc } from './model/doc.ts';
export { constructSpans } from './notation/scan.ts';
export { parseConstruct, type Construct } from './notation/constructs.ts';
export { findCritic, resolveCritic } from './critic.ts';
export { measureUse } from './measure.ts';
