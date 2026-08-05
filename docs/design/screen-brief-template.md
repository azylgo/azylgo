# Screen brief template

Use this compact brief in working notes before implementing a new screen, a substantial redesign or a new cross-screen pattern. Keep it factual and specific to the current task; do not turn it into a presentation.

## 1. Screen

**Name / route:**  
**Surface:** public / guest Navigator / account / case / documents / deadlines / collaboration / settings / generated document  
**Entry point:**  
**Return destination:**

## 2. User and context

**Primary user:**  
**What just happened:**  
**Likely device/context:**  
**Stress, language, literacy or shared-device considerations:**

## 3. Job

**The user needs to:**  
**Why this matters now:**  
**One primary next action:**  
**Safe secondary action or escape path:**

## 4. Risk and certainty

**Immediate safety risk:** none / describe  
**Deadline:** none / exact date / unknown / estimated  
**Irreversible action:**  
**Sensitive data involved:**  
**What is verified:**  
**What comes from the user:**  
**What is estimated or missing:**  
**Source and freshness requirement:**

## 5. Required information

**Must be visible before action:**

- 

**Must be collected now:**

- 

**Can be postponed:**

- 

**Must never be requested or exposed here:**

- 

## 6. Structure

**Context/status label:**  
**Heading:**  
**Lead/explanation:**  
**Critical or blocking notice:**  
**Main content/fields:**  
**Primary action label:**  
**Secondary action label:**  
**Sources/help:**

## 7. Pattern choice

**Existing component/pattern to reuse:**  
**New variant needed:** no / yes — why semantic behavior differs  
**Semantic tokens:**  
**Navigation/focus behavior:**

## 8. States

Mark applicable and describe the important behavior:

- [ ] initial
- [ ] loading
- [ ] saving/uploading
- [ ] ready
- [ ] empty
- [ ] incomplete
- [ ] validation error
- [ ] system error
- [ ] offline
- [ ] blocked/permission denied
- [ ] success
- [ ] urgent/critical
- [ ] expired/revoked/archived

**What data is preserved after failure:**  
**What success actually confirms:**  
**What does not happen automatically:**

## 9. Collaboration and privacy

**Who can see this screen/data:**  
**Who can change it:**  
**Sharing recipient and scope:**  
**Revocation/history requirement:**  
**Notification content/channel:**  
**Sensitive details excluded from URL/log/preview:**

## 10. Mobile, localization and accessibility

**360px layout:**  
**Long-text behavior:**  
**RTL/directional behavior:**  
**Keyboard order:**  
**Focus destination after navigation/error/dialog:**  
**Screen-reader labels/live updates:**  
**Meaning without color/icon:**  
**Reduced-motion behavior:**

## 11. Validation

**Focused checks/tests:**

- 

**Manual scenarios:**

- 360px and desktop;
- keyboard-only;
- long localized strings;
- loading/error/offline/success;
- privacy/permission boundary;
- deadline/source/uncertainty display.

## 12. Decision

**Why this is the smallest complete solution:**  
**Deliberate exception to the design system:** none / describe and add to `decisions.md` if durable.