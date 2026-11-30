# Draft Canvas Preview

**A little ahead of what's next.**

Draft Canvas Preview, at [preview.draftcanvas.dev](https://preview.draftcanvas.dev/), runs the
newest release of any kind: alphas, betas and release candidates as they come, and each stable
release too. [Stable](https://app.draftcanvas.dev/) runs only stable releases. Use Preview to try
upcoming features before they reach Stable.

## What is separate

- **Your diagrams.** Preview keeps its diagrams, history, styles and settings in its own browser
  storage. Nothing you do in Preview changes Stable, and nothing in Stable shows up in Preview.
- **Live sessions.** Preview has its own relay, `relay-preview.draftcanvas.dev`. A Preview session
  never goes through Stable's relay, and the other way round.
- **File formats.** A Preview release may save diagrams in a format Stable can't read yet. Stable
  says so rather than opening them wrongly.

Preview says it is Preview: **Draft Canvas · Preview** beside its name, in the tab's title and in
About, next to the version. Feedback goes to [GitHub](https://github.com/acltabontabon/draft-canvas/issues/new/choose).

## Bring diagrams to Stable

When you want to keep a diagram you made in Preview, copy it to Stable:

1. In Preview's Library, choose **Bring to Stable…**, or find it in `⌘K`.
2. Pick the diagrams. You can also bring your styles, and each diagram's history. History includes
   earlier versions, including anything you've since removed, so it's off unless you ask for it.
3. Stable opens in a new tab and shows what will happen. Confirm there.

Each diagram ends up as one of:

| You'll see | What happens |
| --- | --- |
| Ready to bring over | Copied into Stable's Library |
| Already in Stable | Nothing to do: Stable has the same diagram |
| Different version in Stable | Both are kept. Preview's arrives as "… (from Preview)" |
| Requires a newer Stable release | Not sent: Stable can't read its format yet |

It is a copy: Preview keeps everything. The diagrams go from one tab straight to the other, with
nothing uploaded, and Stable takes them only once you confirm. Trying again never brings the same
diagram twice. A history goes only with a diagram it came with, never onto one that merely shares
its name.

Once Stable can read what Preview makes, Preview's Home offers it once: **Ready for Stable?**

If the two tabs can't talk (a blocked pop-up, or a Stable that doesn't take Preview's diagrams
yet), use **Back up** in Preview, then **Restore…** in Stable. Restoring adds, and never replaces a
diagram that is already there.
