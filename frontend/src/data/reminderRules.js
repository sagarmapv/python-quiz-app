/**
 * Rule-based reminder generation for Points to Remember.
 * Question-aware: uses question text + correct option for contextual learning rules.
 * Max ~20 words, declarative tone. Never uses "The correct answer is" or "Answer:".
 *
 * Before/After examples:
 *
 * Q1: "What is the standard command used to invoke the Python 3 interpreter on Unix?"
 *     Before: "On Unix-based systems, use python3 to invoke the Python 3 interpreter."
 *     After:  "This question checks that on Unix-based systems, the standard command to invoke Python 3 is python3."
 *
 * Q2: "When invoking with 'python3 < script.py', how does the interpreter behave regarding prompts?"
 *     Before: "When running a script with python3 < script.py, the interpreter does not display any prompts."
 *     After:  "When running Python in this way (python3 < script.py), the interpreter does not display prompts."
 *
 * Q3: "Which standard library module must be imported to access command-line arguments?"
 *     Before: "The sys module provides access to interpreter-related variables and functions."
 *     After:  "This question checks that you import the sys module to access command-line arguments."
 */

const MAX_WORDS = 20
const MAX_EXPLANATION_WORDS = 25
const BANNED_PREFIXES = ['the correct answer is', 'answer:', 'correct answer:']

/** Maps (subtopic, option) to rule. Option matched case-insensitively for short values. */
const RULES = {
  'Invoking the Interpreter': {
    'python3': 'On Unix-based systems, use python3 to invoke the Python 3 interpreter.',
    '-c': 'The -c option allows Python code to be executed directly from the command line.',
    'It does not display any prompts.': 'When running a script with python3 < script.py, the interpreter does not display any prompts.',
    'Ctrl-Z then Enter': 'On Windows, use Ctrl-Z then Enter to send EOF and exit the interpreter.',
    'It exits with a zero exit status.': 'A Python program that exits successfully returns an exit status of 0.',
  },
  'Argument Passing': {
    'sys': 'The sys module provides access to interpreter-related variables and functions.',
    '-c': 'When using -c, sys.argv[0] holds the string -c.',
    'The full path of the module file': 'When running a module with -m, sys.argv[0] is the full path of the module file.',
    'A list of strings': 'Command-line arguments in Python are provided as a list of strings.',
    '1': 'When running python3 script.py with no args, sys.argv has length 1.',
  },
  'Interactive Mode': {
    '>>>': 'The primary prompt in Python interactive mode is >>>.',
    '...': 'The secondary prompt for multi-line input is ....',
    'Pressing Enter twice to give a blank line': 'In interactive mode, a blank line is entered by pressing Enter twice.',
    'The value of the last printed expression': 'In interactive mode, _ holds the value of the last printed expression.',
    'The value of the last printed expression.': 'In interactive mode, _ holds the value of the last printed expression.',
    'By entering a completely blank line.': 'Enter a blank line to signal the interpreter to execute a multi-line block.',
  },
  'Source Code Encoding': {
    'UTF-8': 'Python 3 source files use UTF-8 encoding by default.',
    'On the first or second line of the file.': 'The encoding declaration must appear on the first or second line of the file.',
    'It accepts the file since the BOM and encoding declaration are compatible.': 'A UTF-8 BOM and encoding cookie are compatible; the interpreter accepts the file.',
  },
  'The Interpreter and Its Environment': {
    '#!': 'The shebang #! at the start of a script allows it to run as a standalone program on Unix.',
    'Giving the file executable permissions (e.g., via chmod).': 'After adding a shebang, use chmod to make the script executable.',
  },
  'Numbers': {
    '//': 'The // operator performs floor division and returns the integer quotient.',
    '-6': 'Floor division rounds toward negative infinity; -17 // 3 equals -6.',
    '%': 'The % operator returns the remainder of a division.',
  },
  'Using Python as a Calculator': {
    'The result of the last printed expression': 'The underscore variable _ holds the last printed expression result.',
    'The result of the last printed expression.': 'The underscore variable _ holds the last printed expression result.',
  },
  'Text': {},
  'Lists': {},
  'First Steps Towards Programming': {},
  'if Statements': {},
  'for Statements': {},
  'The range() Function': {},
  'break and continue Statements, and else Clauses on Loops': {},
  'pass Statements': {},
  'match Statements': {},
  'Defining Functions': {},
  'Default Argument Values': {},
  'Keyword Arguments': {},
  'More on Lists': {},
  'Using Lists as Stacks': {},
  'Using Lists as Queues': {},
  'List Comprehensions': {},
  'Tuples and Sequences': {},
  'Sets': {},
  'Dictionaries': {},
  'Errors and Exceptions': {},
  'Classes': {},
  'Modules': {},
  'Input and Output': {},
  'More on Modules': {},
  'Operating System Interface': {},
  'Command Line Arguments': {},
  'General': {},
}

function normalizeOption(opt) {
  if (!opt || typeof opt !== 'string') return ''
  const t = opt.trim()
  if (t.length === 1 && /^[A-D]$/i.test(t)) return t.toUpperCase()
  return t
}

function truncateToMaxWords(s, max = MAX_WORDS) {
  const words = (s || '').trim().split(/\s+/).filter(Boolean)
  if (words.length <= max) return words.join(' ')
  return words.slice(0, max).join(' ') + '.'
}

function hasBannedPrefix(s) {
  const lower = (s || '').toLowerCase().trim()
  return BANNED_PREFIXES.some((p) => lower.startsWith(p))
}

function isShortInstructional(s) {
  const t = (s || '').trim()
  const words = t.split(/\s+/).filter(Boolean).length
  return words > 0 && words <= MAX_EXPLANATION_WORDS && !hasBannedPrefix(t)
}

/**
 * Final normalization: convert assessment-centric phrasing into learner-centric knowledge statements.
 * - Strips \"This question checks that ...\" and rewrites into standalone Python facts.
 * - Ensures no mentions of \"this question\", \"checks that\", or \"answer\" remain.
 */
function normalizeReminderSentence(s) {
  let text = (s || '').trim()
  if (!text) return ''

  // Normalize trailing period
  text = text.replace(/\s*\.\s*$/, '.')

  // Handle \"This question checks that ...\" prefix explicitly
  const m = text.match(/^This question checks that\s+(.*)$/i)
  if (m) {
    let core = m[1].trim()
    core = core.replace(/\.\s*$/, '')

    // Special case: \"you import the X module to Y\" -> \"In Python, the X module is used to Y.\"
    const importMatch = core.match(/^you\s+import\s+the\s+(.+? module)\s+to\s+(.+)$/i)
    if (importMatch) {
      const modulePart = importMatch[1]
      let purpose = importMatch[2].replace(/\.\s*$/, '')
      const out = `In Python, the ${modulePart} is used to ${purpose}.`
      return truncateToMaxWords(out)
    }

    // If core already starts with a context word, just capitalize and use it directly
    if (/^(on|in|with|when)\s/i.test(core)) {
      core = core[0].toUpperCase() + core.slice(1)
      return truncateToMaxWords(core + '.')
    }

    // Generic: turn into \"In Python, ...\" knowledge statement
    if (!/^In\s+/i.test(core)) {
      core = `In Python, ${core}`
    }
    return truncateToMaxWords(core + '.')
  }

  // Safety: strip any leftover assessment language if it appears mid‑sentence
  text = text
    .replace(/This question/gi, '')
    .replace(/checks that/gi, '')
    .replace(/answer[:\s]*/gi, '')
    .trim()

  if (!text) return ''
  return text
}

/**
 * Question-aware: derive a rule using intent-based templates (question text + correct option).
 * Reflects what the question was testing, not just the correct choice.
 */
function deriveQuestionAwareRule(questionText, option, subtopic) {
  const q = (questionText || '').trim()
  const opt = (option || '').trim()
  if (!q || !opt) return ''

  const optClean = opt.replace(/\s*\.\s*$/, '')
  const optShort = opt.length <= 40

  // "This question checks that [concept]."
  if (/^What\s+is\s+the\s+standard\s+command/i.test(q) && optShort) {
    return truncateToMaxWords(`This question checks that on Unix-based systems, the standard command to invoke Python 3 is ${opt}.`)
  }
  if (/^Which\s+standard\s+library\s+module\s+must\s+be\s+imported/i.test(q) && optShort) {
    return truncateToMaxWords(`This question checks that you import the ${opt} module to access command-line arguments.`)
  }
  if (/^What\s+is\s+the\s+visual\s+indicator/i.test(q) && optShort) {
    return truncateToMaxWords(`This question checks that >>> is the primary prompt in interactive mode.`)
  }
  if (/^What\s+type\s+of\s+object\s+is\s+sys\.argv/i.test(q)) {
    return truncateToMaxWords(`This question checks that sys.argv is a list of strings.`)
  }

  // "When running Python in this way…"
  if (/when\s+invoking\s+the\s+interpreter\s+with|python3\s+<\s+script|does not display.*prompt/i.test(q)) {
    return truncateToMaxWords(`When running Python in this way (python3 < script.py), the interpreter does not display prompts.`)
  }
  if (/EOF|Ctrl-Z|Ctrl-D|exit the interpreter|keyboard shortcut/i.test(q)) {
    if (/Windows/i.test(q) && (opt.includes('Ctrl-Z') || opt.includes('Enter'))) {
      return truncateToMaxWords(`This question checks that on Windows, Ctrl-Z then Enter sends EOF to exit the interpreter.`)
    }
    if (/encounters an EOF|exits with.*zero/i.test(q)) {
      return truncateToMaxWords(`This question checks that a successful Python exit returns exit status 0.`)
    }
  }
  if (/python3 -c.*sys\.argv\[0\]|sys\.argv\[0\].*\-c/i.test(q) || (/If you run.*-c/i.test(q) && opt === '-c')) {
    return truncateToMaxWords(`When running Python with -c, sys.argv[0] holds the string -c.`)
  }
  if (/When running a module using ['\`]python3 -m/i.test(q)) {
    return truncateToMaxWords(`When running a module with -m, sys.argv[0] is the full path of the module file.`)
  }

  // "In Python, when X happens…"
  if (/In Python interactive mode, what tells the interpreter that a multi-line block/i.test(q)) {
    return truncateToMaxWords(`In Python, when in interactive mode, a blank line (Enter twice) signals the block is complete.`)
  }
  if (/In interactive mode, what does the special variable ['\`]_\s*['\`]/i.test(q)) {
    return truncateToMaxWords(`In Python, when in interactive mode, _ holds the value of the last printed expression.`)
  }
  if (/When typing a multi-line construct.*how do you signal the interpreter/i.test(q)) {
    return truncateToMaxWords(`In Python, when typing a multi-line block in interactive mode, enter a blank line to execute it.`)
  }
  if (/^Which\s+operator\s+/i.test(q) && optShort) {
    const rest = q.replace(/^Which\s+operator\s+/i, '').replace(/\s*\?\s*$/, '')
    return truncateToMaxWords(`In Python, the ${opt} operator ${rest}.`)
  }

  // Encoding, shebang, chmod
  if (/character encoding|encoding used for Python 3 source/i.test(q) && optShort) {
    return truncateToMaxWords(`This question checks that Python 3 source files use UTF-8 encoding by default.`)
  }
  if (/encoding declaration.*must.*appear|where must the encoding/i.test(q)) {
    return truncateToMaxWords(`This question checks that the encoding declaration appears on the first or second line.`)
  }
  if (/shebang|#!|character sequence.*executed.*standalone/i.test(q)) {
    return truncateToMaxWords(`This question checks that #! at the start of a script allows standalone execution on Unix.`)
  }
  if (/executable permissions|chmod|run the script using/i.test(q)) {
    return truncateToMaxWords(`This question checks that chmod is used to give executable permissions after adding a shebang.`)
  }

  // sys.argv length
  if (/length of sys\.argv|sys\.argv.*without.*arguments/i.test(q)) {
    return truncateToMaxWords(`This question checks that with no extra arguments, sys.argv has length 1.`)
  }

  // Numbers (floor division, remainder)
  if (/floor division|result of.*\/\/|integer quotient/i.test(q) && (opt === '//' || opt === '-6')) {
    return truncateToMaxWords(`This question checks that // performs floor division, rounding toward negative infinity.`)
  }
  if (/remainder|remainder of a division/i.test(q) && opt === '%') {
    return truncateToMaxWords(`This question checks that % returns the remainder of a division.`)
  }

  // Generic "This question checks that…" for What/Which questions with short options
  if ((/^What\s+is\s+/i.test(q) || /^Which\s+/i.test(q)) && optShort) {
    const concept = q.replace(/\s*\?\s*$/, '').toLowerCase()
    return truncateToMaxWords(`This question checks that ${concept} is ${opt}.`)
  }

  // "When X, Y happens."
  if (/^When\s+/i.test(q) || /^If\s+/i.test(q)) {
    if (opt.length > 40) return truncateToMaxWords(optClean)
    return truncateToMaxWords(`In Python, when this situation arises, ${optClean}.`)
  }

  return ''
}

/**
 * Tries to derive a rule from question pattern when no explicit rule exists (answer-based fallback).
 */
function deriveFromQuestion(question, option, subtopic) {
  const q = (question || '').trim()
  const opt = (option || '').trim()
  if (!q || !opt) return ''

  if (opt.length > 50 && !hasBannedPrefix(opt)) {
    return truncateToMaxWords(opt.replace(/\s*\.\s*$/, ''))
  }

  if (/^Which\s+operator\s+/i.test(q)) {
    const rest = q.replace(/^Which\s+operator\s+/i, '').replace(/\s*\?\s*$/, '')
    return truncateToMaxWords(`In Python, the ${opt} operator ${rest}.`)
  }

  if (/^What\s+is\s+the\s+/i.test(q)) {
    const stem = q.replace(/^What\s+is\s+the\s+/i, '').replace(/\s*\?\s*$/, '').toLowerCase()
    return truncateToMaxWords(`The ${stem} is ${opt}.`)
  }

  if (/^Which\s+/i.test(q)) {
    const rest = q.replace(/^Which\s+/i, '').replace(/\s*\?\s*$/, '')
    return truncateToMaxWords(`The ${opt} ${rest}.`)
  }

  if (/^What\s+does\s+/i.test(q) || /^In .+, what does /i.test(q)) {
    return truncateToMaxWords(`In Python, ${opt}.`)
  }

  if (/^How\s+does\s+/i.test(q) || /^When\s+/i.test(q)) {
    return truncateToMaxWords(opt.endsWith('.') ? opt : opt + '.')
  }

  return truncateToMaxWords(`In ${subtopic || 'Python'}, ${opt}.`)
}

/**
 * Returns a contextual rule for the given question. One sentence, max ~20 words.
 * Priority: short explanation → question-aware templates → answer-based rules → fallback.
 * Never uses banned phrases.
 */
export function deriveReminderRule(question) {
  if (!question) return ''

  const opt = question.options?.[question.correct_option]
  if (!opt) return ''

  const subtopic = question.subtopic || 'General'
  const qText = question.question || ''

  let base = ''

  // 1. Prefer explanation only if short and instructional
  if (question.explanation && typeof question.explanation === 'string') {
    const ex = question.explanation.trim()
    if (ex && isShortInstructional(ex)) {
      base = truncateToMaxWords(ex)
    }
  }

  // 2. Question-aware: use question text + correct option with intent-based templates
  if (!base) {
    const questionAware = deriveQuestionAwareRule(qText, opt, subtopic)
    if (questionAware && !hasBannedPrefix(questionAware)) {
      base = questionAware
    }
  }

  // 3. Answer-based RULES lookup
  if (!base) {
    const rulesForSubtopic = RULES[subtopic]
    if (rulesForSubtopic) {
      const exact = rulesForSubtopic[opt] || rulesForSubtopic[opt.replace(/\s*\.\s*$/, '')]
      if (exact && !hasBannedPrefix(exact)) {
        base = truncateToMaxWords(exact)
      } else {
        const optNorm = normalizeOption(opt)
        const byKey = Object.entries(rulesForSubtopic).find(
          ([k]) => normalizeOption(k) === optNorm || normalizeOption(k.replace(/\s*\.\s*$/, '')) === optNorm
        )
        if (byKey?.[1] && !hasBannedPrefix(byKey[1])) {
          base = truncateToMaxWords(byKey[1])
        }
      }
    }
  }

  // 4. Answer-based pattern fallback
  if (!base) {
    const derived = deriveFromQuestion(qText, opt, subtopic)
    if (derived && !hasBannedPrefix(derived)) {
      base = derived
    } else {
      base = truncateToMaxWords(`In ${subtopic}, ${opt}.`)
    }
  }

  return normalizeReminderSentence(base)
}
