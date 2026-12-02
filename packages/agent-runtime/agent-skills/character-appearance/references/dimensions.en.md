# Ten-Dimension Writing Guide

A character appearance description is expanded across ten dimensions. One or two sentences per dimension; together they form an appearance card that can be used directly as the base draft for an image-generation prompt. The rules and examples below are a quality bar, not a template — the dimension order and names stay fixed; the content varies with the character.

## Quality Bar (shared by all dimensions)

1. **Be specific about shape, size, and color**: write "narrow, elongated eye slits with slightly drooping outer corners," not "beautiful eyes"; write "brick-red lips," not "alluring lips."
2. **Make trade-offs; allow imperfection**: one flaw is more memorable than ten virtues. A slight asymmetry like "the right jaw angle sits about 1mm higher than the left" is the most powerful detail an image model can use to anchor identity.
3. **All dimensions point to the same person**: bone structure, makeup, and presence must corroborate one another (a lean bone structure pairs with a cool-toned makeup look), not each go its own way.
4. **Only write what is visible and filmable**: psychology and history never appear directly; they serve only as the basis for derivation.
5. **Make origin and era traceable**: nationality/ethnicity, era, and region must come from the screenplay, character bio, or worldbuilding settings — never invent a specific background to make a character feel more distinctive. Translate narrative facts into visible facial features, skin texture, hair texture, and wear; never paste identity labels or historical exposition into `appearance`.
6. **Do not substitute labels for a face**: nationality, ethnicity, and era are not shortcuts to one fixed look. Describe only observable traits consistent with this character's actual origin, avoid stereotypes, and do not let a modern default face erase the character's regional and period baseline.

## Source Check (complete before drafting; do not write into appearance)

Before writing, extract four facts from the screenplay, character bio, and worldbuilding. Never present an unsupported detail as certain:

- Nationality/ethnicity or regional origin:
- Era, region, and social circumstances:
- Source evidence (scene, dialogue, or the relevant bio passage):
- Inferred details and how they will be framed:

Use the screenplay and character bio as the main evidence for the person; let worldbuilding constrain era and region. If the sources conflict, do not invent a third version. Use the most specific description that does not contradict the setting, and name the uncertainty when delivering the draft.

## The Ten Dimensions

### [Gender] Gender presentation

Describe the character's gender presentation and its direct effect on facial lines, build, and styling language. Write only what is visible on screen; do not add an identity argument unrelated to the story.

### [Nationality/Ethnicity] Nationality, ethnicity, and regional facial baseline

First establish the nationality, ethnicity, or regional origin supported by the screenplay or bio, then translate it into a facial baseline: bone-structure type, skin-tone range, hair color and texture, and broad eye/nose/lip proportions. Nationality is not ethnicity, and ethnicity does not equal one fixed appearance. Never substitute flags, costume, or a conceptual label for facial features. Define fictional peoples by the worldbuilding rather than mapping them onto a real nationality or ethnicity.

### [Era] Period setting and visible traces of life

Describe the visible traces left by the story's period, region, and living conditions: apparent age, skin tone and sun exposure, skin texture, teeth and old injuries, signs of nutrition and labor, natural brow shape, and baseline hair length. Do not stop at empty labels such as "period feel" or "olden times"; translate the era into shapes, colors, textures, and wear. Replaceable makeup, wardrobe, and hair ornaments still belong in `look.stylingNote`.

### [Bone structure] Face shape and skeleton

Name the face shape with geometric shapes (diamond / square-round / oval / long face); describe the lines and volume of the cheekbones, temples, jawline, and chin. Bone structure is the base of presence: a lean bone structure reads cool and sharp; a blunt, heavy bone structure reads deep and weighty.

### [Facial features] Eyes, brows, nose, lips

Give shape + size + color for each: eyes (depth of the eye sockets, monolid or double lid, eye-slit shape, direction of the outer corners), brows (straight or arched, thickness, tapered tail), nose (height and width of the bridge, size of the tip), lips (fullness, cupid's bow, lip color). At most one sentence each; vary the detail — no need to distribute effort evenly.

### [Makeup] Makeup style and trade-offs

Describe the style (minimalist cool-toned / heavy / bare-faced). "What is not applied" matters as much as "what is applied" — "no blush, clean outer eye corners" carries far more information than "light makeup." If there is no makeup, still write "bare-faced" and give the skin texture.

### [Hair] Hair color, texture, and styling

Hair color and texture are stable features (written into appearance); the updo and hair accessories are styling design (written into look.stylingNote). The two stay consistent and are maintained separately.

### [Identification] Stable identifying marks

One or two locatable marks: moles, spots, scars, birthmarks, asymmetries. Give position and size ("a small light-brown freckle above the left cheekbone"). This is the anchor that keeps the character consistent across shots and generations; better to give fewer marks than to give ones that cannot be located.

### [Presence] Visual aura

A summary of the aura in three keywords or fewer + gaze or expression habits ("cold, sharp, aloof, with a scrutinizing gaze"). Only describe aura that can be seen; no personality analysis.

### [Posture] Default physical habits

Describe a signature pose or physical habit the character can sustain alone, such as where their arms are crossed, the angle of their chin, or which side their weight rests on. Keep personal assistive devices established for the character. Describe body position and leave out actions such as embracing another person, leaning on a vehicle, or sitting on scene furniture.

## Portrait Presentation Line

When drafting or rewriting an appearance description, add a separate `[Presentation]` line at the end of `appearance`. Include it even for text-only requests. Use this wording for clearly adult human characters.

`[Presentation] Uniform solid-color background. Shoulders-up close-up with the face centered and the lower edge near the collarbones. Bare shoulders and neck, with no collar, straps, or clothing visible in frame.`

- Use a single background color without gradients, textures, patterns, or scenery.
- For minors or humans of unclear age, use appropriate clothing with the same framing and solid-color background.
- For non-human characters, choose framing, background, and attire that suit their form and established design. Keep the solid background when it fits, frame the most recognizable features, and preserve natural coverings such as fur, scales, or shells.
- Use the literal tag `[Presentation]` or `[呈现]`, followed by text in the drama's content language.

## Example 1 (Baseline example)

[Gender] A woman
[Nationality/Ethnicity] Jiangnan Han Chinese female face; a cool-to-warm pale skin-tone range; fine, naturally black hair
[Era] Shanghai in the 1940s, around 30; postwar urban life leaves faint dryness, lips a naturally muted brick-red with little sheen, a naturally fine, gently curved brow, and no modern polished look
[Bone structure] A narrow, elongated diamond-shaped face; high but lean cheekbones, slightly hollow temples, a jawline that tapers, a chin narrow and pointed
[Facial features] Deep-set eyes, monolid, narrow elongated eye slits with slightly drooping outer corners; straight, fine brows with a delicate shape tapering to a point at the tail; a high, narrow nose bridge with a small tip; thin lips with a clear cupid's bow, brick-red lip color
[Makeup] Minimalist cool-toned look: clearly defined but not heavy brows, clean outer eye corners, no blush, brick-red lips
[Hair] Long black hair gathered low into a half-up bun, a few loose strands at the temples, a plain slender silver hairpin
[Identification] A small light-brown freckle about 1mm above the left cheekbone; the right jaw angle sits about 1mm higher than the left
[Presence] Cold, sharp, aloof, with a scrutinizing gaze
[Posture] Torso upright, arms crossed at the chest, held below the chest line, hands never touching the face
[Presentation] Uniform solid-color background. Shoulders-up close-up with the face centered and the lower edge near the collarbones. Bare shoulders and neck, with no collar, straps, or clothing visible in frame.

## Example 2 (Contrast of a different character type)

[Gender] A middle-aged man
[Nationality/Ethnicity] Han Chinese male face from northeast China; deeper skin tone; coarse, salt-and-pepper hair
[Era] A northern industrial city in the 1980s, around 45; long outdoor and factory work leaves deep forehead and crow's-feet lines, coarser skin texture, and a jaw that often looks bluish after shaving
[Bone structure] A square-round face; a wide, blunt jaw angle; flat cheekbones; a prominent brow ridge; three faint horizontal lines on the forehead
[Facial features] Double eyelids with deep folds, slightly sunken eye sockets, crow's-feet at the outer corners; thick, coarse brows with a scattered tail; a wide, straight nose bridge with flared nostrils; thick lips with naturally downturned corners, dark purplish lip color
[Makeup] Bare-faced; dry skin with fine flaking; stubble shaved clean but the jaw still bluish
[Hair] Salt-and-pepper short hair, sides buzzed flat, slightly longer on top swept forward, coarse texture
[Identification] An old scar at the tail of the right brow, where the brow breaks; the left little finger missing one segment
[Presence] Weighty, blunt, reliable; the gaze drops more often than it meets yours directly
[Posture] Slightly hunched; hands habitually in the cargo pants pockets; weight resting on the right leg when standing
[Presentation] Uniform solid-color background. Shoulders-up close-up with the face centered and the lower edge near the collarbones. Bare shoulders and neck, with no collar, straps, or clothing visible in frame.

Note what the two examples share: every dimension has a concrete shape or locatable detail, both give an asymmetry or a mark, presence corroborates bone structure and makeup, both nationality/ethnicity and era become visible traces on the body, and both end with the fixed `[Presentation]` line. Do not copy the specific values of the examples — what you copy is the density and the way trade-offs are made.
