import { describe, expect, it } from "vitest"

import {
  arxivId,
  chosenFigures,
  figureCredit,
  figuresIn,
  paperFigures,
  reusableLicence
} from "../src/figures.mjs"
import { buildStoryPrompt } from "../src/story.mjs"

const html = `
<figure class="ltx_figure" id="S1.F1"><img src="2612.11961v1/images/teaser.png" alt="">
<figcaption class="ltx_caption"><span>Figure 1: </span>An overview of the reward debugger and how it finds bad rewards.</figcaption></figure>
<figure class="ltx_figure" id="S1.F2"><img src="a.png"><img src="b.png">
<figcaption>Figure 2: Two panels side by side that only work together.</figcaption></figure>
<figure class="ltx_figure" id="S1.F3"><img src="2612.11961v1/images/r.png">
<figcaption>Figure 3: Results for <math alttext="r"><mi>r</mi><annotation encoding="application/x-tex">r</annotation></math> across tasks &amp; seeds.</figcaption></figure>`

describe("figures", () => {
  it("allows only licences that permit reuse with credit", () => {
    expect(reusableLicence("http://creativecommons.org/licenses/by/4.0/")).toBe(
      "CC BY 4.0"
    )
    expect(
      reusableLicence("http://creativecommons.org/licenses/by-sa/4.0/")
    ).toBe("CC BY-SA 4.0")
    expect(
      reusableLicence("http://creativecommons.org/publicdomain/zero/1.0/")
    ).toBe("CC0 1.0")
    expect(
      reusableLicence("http://creativecommons.org/licenses/by-nc-nd/4.0/")
    ).toBe("")
    expect(
      reusableLicence("http://arxiv.org/licenses/nonexclusive-distrib/1.0/")
    ).toBe("")
  })

  it("reads the arXiv id from any arXiv address", () => {
    expect(arxivId("https://arxiv.org/abs/2612.11961")).toBe("2612.11961")
    expect(arxivId("https://arxiv.org/pdf/2612.11961v2")).toBe("2612.11961")
    expect(arxivId("https://example.com/2612.11961")).toBe("")
  })

  it("finds single-picture figures with clean captions and full addresses", () => {
    const found = figuresIn(html, "https://arxiv.org/html/2612.11961")
    expect(found).toEqual([
      {
        number: 1,
        src: "https://arxiv.org/html/2612.11961v1/images/teaser.png",
        caption:
          "An overview of the reward debugger and how it finds bad rewards."
      },
      {
        number: 3,
        src: "https://arxiv.org/html/2612.11961v1/images/r.png",
        caption: "Results for r across tasks & seeds."
      }
    ])
  })

  it("fetches nothing for a paper whose licence does not allow reuse", async () => {
    const fetchImpl = async () => {
      throw new Error("should not fetch")
    }
    const out = await paperFigures({
      url: "https://arxiv.org/abs/2612.11961",
      rights: "http://arxiv.org/licenses/nonexclusive-distrib/1.0/",
      fetchImpl
    })
    expect(out.figures).toEqual([])
  })

  it("keeps the writer's picks that exist, at most two, with a credit line", () => {
    const paper = {
      id: "2612.11961",
      licence: "CC BY 4.0",
      figures: figuresIn(html, "https://arxiv.org/html/2612.11961")
    }
    const picks = [
      { number: 1, after: 1, caption: "How the debugger spots a bad reward." },
      { number: 1, after: 2, caption: "Again" },
      { number: 9, caption: "Not in the paper" },
      { number: 3, caption: "  " }
    ]
    expect(
      chosenFigures(picks, paper, ["Ana Li", "Ben Ode", "Cy Park"])
    ).toEqual([
      {
        number: 1,
        src: "https://arxiv.org/html/2612.11961v1/images/teaser.png",
        caption: "How the debugger spots a bad reward.",
        after: 1,
        credit: "Figure 1 from Ana Li et al., arXiv:2612.11961, CC BY 4.0"
      }
    ])
    expect(
      figureCredit({
        number: 2,
        authors: ["A", "B"],
        id: "1",
        licence: "CC0 1.0"
      })
    ).toBe("Figure 2 from A and B, arXiv:1, CC0 1.0")
  })

  it("offers the captions to the writer only when there are figures", () => {
    const sources = [{ name: "Paper", text: "Text." }]
    expect(buildStoryPrompt({ sources, today: "t" })).not.toContain("FIGURES")
    const prompt = buildStoryPrompt({
      sources,
      today: "t",
      figures: [{ number: 1, caption: "An overview of the method." }]
    })
    expect(prompt).toContain("Figure 1: An overview of the method.")
    expect(prompt).toContain('"figures"')
  })
})
