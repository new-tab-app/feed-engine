---
title: A plain guide to embeddings
summary: The idea behind recommendations and semantic search, explained with a map of words instead of maths.
topics: [ai]
tags: ["field:embeddings", "audience:general", "tone:neutral", "timeliness:evergreen", "depth:standard", "visual:map of glowing dots", "style:data"]
source: New Tab Notes
author: New Tab
publishedAt: 2026-11-24
license: Own writing (sample)
kind: analysis
cover: {"motif": "network"}
keyFacts: ["An embedding turns text into a list of numbers", "Similar meanings end up close together", "Search, recommendations and clustering all use them"]
pick: true
---

Imagine a huge map where every word, sentence or article has a spot. Things that mean similar things sit close together: "puppy" lands near "dog", and an article about sourdough lands near one about baking bread.

An **embedding** is simply the coordinates of a spot on that map. A model reads the text and writes down a long list of numbers — often a few hundred — that place it on the map.

## Why this is useful

Once everything has coordinates, "find me things like this" becomes "find the nearest neighbours". That is how many recommendation and search features work:

- **Search by meaning.** A search for "cheap flights" can find a page that only says "budget airfare".
- **Recommendations.** If you liked three articles, look for others sitting near them.
- **Grouping.** Articles that cluster together probably share a theme.

## What it can't do

Distance on the map captures _similarity_, not _truth_. Two articles that disagree completely can sit side by side because they discuss the same topic.

> A good mental model: embeddings tell you what a text is _about_, not whether it is _right_.
