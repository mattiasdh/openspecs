# Third-party notes

The licences of the crates this package is built from are checked with `cargo deny check licenses
sources` (see `deny.toml`). A program built from this package contains their code: whoever
distributes it must also distribute their licence texts. The points below need attention.

## docxide-pdf

The built-in converter is [docxide-pdf](https://crates.io/crates/docxide-pdf) 0.23.3, licensed
under Apache-2.0.

## jpeg-encoder

docxide-pdf uses [jpeg-encoder](https://crates.io/crates/jpeg-encoder), which is licensed
`(MIT OR Apache-2.0) AND IJG`. The licence of the Independent JPEG Group is permissive and asks for
this acknowledgement in the documentation of a program that contains the code:

This software is based in part on the work of the Independent JPEG Group.

## Inter

The example file `examples/word_pdf/neutral.docx` embeds the font Inter.
Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter). It is licensed under
the [SIL Open Font License, Version 1.1](https://openfontlicense.org).
