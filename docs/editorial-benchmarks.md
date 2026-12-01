# Study writer editorial benchmarks

The examples in `tests/fixtures/editorial-benchmarks.ts` are fictional. They describe what to look for when reviewing a draft.

1. A two-line aphorism or slogan stands in for an argument.
2. A draft restates an existing belief without developing it.
3. A copied opening loses the original irony or humour.
4. A copied list relabels the same point instead of advancing the reasoning.
5. A conversation or quotation is invented.
6. The subject repeats while the source citations change.
7. Two entries from the same day are presented as independent synthesis.
8. The writer claims to have applied a correction that the copy does not show.
9. Page headings and metadata push actual ideas out of the brief.
10. A preferred revision traces what a measurement changes in behaviour, decisions and outcomes.

Offline tests cover idea-window selection, the recent-subject evidence boundary, supported Notion interpretations, exact creator excerpts, and learning-review quotes. They do not grade originality, voice, humour, reasoning, or publishability. Those remain editorial decisions for VB after coordinated activation and separate live approval.

`benchmarks/private/` is ignored by Git. If local JSON examples are present there, the test checks substantial text strings against the synthetic fixture and reports only a generic failure. Keep local examples out of logs, Git, and PR descriptions.
