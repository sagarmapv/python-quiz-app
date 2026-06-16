// Load all topic question JSONs from data/topics dynamically.
// Excludes: 0_Master-topics-subtopics.json, any file starting with "_".
// Merges questions into one list; preserves topic (from filename), subtopic, complexity, fallback_question_id.
// Exposes selectors only; no adaptive logic.

const EXCLUDED_FILES = [
  '0_Master-topics-subtopics.json',
]

function shouldLoad(filename) {
  if (EXCLUDED_FILES.includes(filename)) return false
  if (filename.startsWith('_')) return false
  return true
}

function topicFromFilename(filename) {
  const base = filename.replace(/\.json$/, '')
  const parts = base.split('_')
  return parts.length > 1 ? parts.slice(1).join(' ') : base.replace(/_/g, ' ')
}

const topicModules = import.meta.glob('./topics/*.json', { eager: true })

const allQuestionsList = []
/** Precomputed topic/subtopic question metrics for adaptive sequencing. */
const topicMeta = {}

function numericPrefixFromFilename(filename) {
  const match = filename.match(/^(\d+)_/)
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY
}

const sortedTopicEntries = Object.entries(topicModules)
  .map(([path, mod]) => {
    const filename = path.split('/').pop() || path.replace(/^.*[/\\]/, '')
    return { path, mod, filename }
  })
  .filter(({ filename }) => shouldLoad(filename))
  .sort((a, b) => {
    const aNum = numericPrefixFromFilename(a.filename)
    const bNum = numericPrefixFromFilename(b.filename)
    if (aNum !== bNum) return aNum - bNum
    // Stable tie-breaker (alphabetical) for any unexpected collisions
    return a.filename.localeCompare(b.filename)
  })

for (const { filename, mod } of sortedTopicEntries) {
  if (!shouldLoad(filename)) continue

  const data = mod.default
  if (!data || !Array.isArray(data.questions)) continue

  const topic = topicFromFilename(filename)

  // Group questions by subtopic while preserving:
  // - Topic order (by filename)
  // - Subtopic discovery order within a topic
  // - Question order within each subtopic
  const bySubtopic = {}
  const subtopicOrder = []

  for (const q of data.questions) {
    const key = q.subtopic || '__GENERAL__'
    if (!bySubtopic[key]) {
      bySubtopic[key] = []
      subtopicOrder.push(key)
    }
    bySubtopic[key].push(q)
  }

  // Compute topic-level and subtopic-level metrics (no sequencing logic)
  const subtopicsMeta = {}
  let totalAttemptableQuestions = 0

  for (const subtopicKey of subtopicOrder) {
    const totalQuestions = bySubtopic[subtopicKey].length
    const attemptableQuestions =
      totalQuestions <= 3 ? totalQuestions : Math.ceil(totalQuestions / 2)
    const displayName = subtopicKey === '__GENERAL__' ? 'General' : subtopicKey
    subtopicsMeta[displayName] = { totalQuestions, attemptableQuestions }
    totalAttemptableQuestions += attemptableQuestions
  }

  topicMeta[topic] = {
    totalQuestions: data.questions.length,
    totalAttemptableQuestions,
    subtopics: subtopicsMeta,
  }

  for (const subtopicKey of subtopicOrder) {
    for (const q of bySubtopic[subtopicKey]) {
      allQuestionsList.push({
        ...q,
        topic,
        // subtopic, complexity, fallback_question_id preserved via ...q
      })
    }
  }
}

/**
 * Returns all questions from every topic file (excluding metadata/backbone and _-prefixed).
 */
export function getAllQuestions() {
  return allQuestionsList
}

/**
 * Returns questions for a given topic name (derived from filename).
 */
export function getQuestionsByTopic(topicName) {
  return allQuestionsList.filter((q) => q.topic === topicName)
}

/**
 * Returns questions for a given topic and subtopic.
 */
export function getQuestionsByTopicAndSubtopic(topicName, subtopic) {
  return allQuestionsList.filter(
    (q) => q.topic === topicName && q.subtopic === subtopic
  )
}

/**
 * Returns precomputed topic/subtopic question metrics (totalQuestions, attemptableQuestions).
 */
export function getTopicMeta() {
  return topicMeta
}

/**
 * Log a readable topic/subtopic metrics summary once at load time.
 */
function logTopicMetaSummary() {
  const lines = ['[Topic summary]']
  for (const [topicName, meta] of Object.entries(topicMeta)) {
    lines.push(`Topic: ${topicName}`)
    for (const [subtopicName, st] of Object.entries(meta.subtopics)) {
      lines.push(`  - ${subtopicName}: total=${st.totalQuestions}, attemptable=${st.attemptableQuestions}`)
    }
    lines.push('')
  }
  console.log(lines.join('\n').trim())
}

logTopicMetaSummary()
