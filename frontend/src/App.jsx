import { useState, useRef } from 'react'
import { getAllQuestions, getTopicMeta } from './data/questionLoader'
import { deriveReminderRule } from './data/reminderRules'
import './App.css'

const MAX_POINTS_PER_TOPIC = 5

function App() {
  const allQuestions = getAllQuestions()
  const topicMeta = getTopicMeta()
  const topicResultsRef = useRef([])
  const topicSubtopicsAccumulatorRef = useRef({})
  const fallbackUsedRef = useRef({})
  const lastQuestionWasFallbackRef = useRef(null)
  const pointsToRememberRef = useRef([])
  const [selectedOption, setSelectedOption] = useState('')
  const [currentIndex, setCurrentIndex] = useState(0)
  // Phase-1: track wrong attempts per question id (in-memory only)
  const [wrongAttempts, setWrongAttempts] = useState(() => ({}))
  // Minimal feedback: last submitted answer correct/incorrect (for future adaptive logic)
  const [lastResult, setLastResult] = useState(null)
  // Runtime counters: progress within current subtopic (reset on subtopic change)
  const [currentSubtopicStats, setCurrentSubtopicStats] = useState(() => ({
    attempted: 0,
    correct: 0,
  }))
  // Runtime counters: progress within current topic (accumulate across subtopics)
  const [currentTopicStats, setCurrentTopicStats] = useState(() => ({
    attempted: 0,
    correct: 0,
  }))
  // UI-only: when topic naturally completes, show completion screen before advancing
  const [topicCompletionScreen, setTopicCompletionScreen] = useState(null)
  // UI-only: when user exits or finishes all topics
  const [showFinalSummary, setShowFinalSummary] = useState(false)
  // UI-only: lightweight micro-reinforcement session (practice Points to Remember)
  const [practiceSession, setPracticeSession] = useState(null)

  // Get the current question based on currentIndex
  const question = allQuestions[currentIndex]
  // Derive subtopic directly from question (single source of truth)
  const subtopic = question?.subtopic || 'General'

  // Check if we're on the last question
  const isLastQuestion = currentIndex === allQuestions.length - 1

  // Build simple recall questions from Points to Remember (cloze-style)
  function buildPracticeItem(reminderText) {
    if (!reminderText) return null
    let sentence = reminderText.trim().replace(/\s+/g, ' ')
    if (!/[.!?]$/.test(sentence)) sentence += '.'

    const lower = sentence.toLowerCase()
    const patterns = [
      ' is used to ',
      ' is used for ',
      ' are used to ',
      ' are used for ',
      ' returns ',
      ' is ',
      ' are ',
    ]

    let sepIndex = -1
    let sep = ''
    for (const p of patterns) {
      const idx = lower.indexOf(p.trim())
      if (idx !== -1) {
        sepIndex = idx
        sep = p.trim()
        break
      }
    }

    let question = ''
    let answer = ''

    if (sepIndex !== -1) {
      const sepLen = sep.length
      const before = sentence.slice(0, sepIndex)
      const after = sentence.slice(sepIndex + sepLen)
      const rightRaw = after.trim().replace(/[.!?]\s*$/, '')
      const leftRaw = before.trim()

      if (sep === 'is' || sep === 'are') {
        const rightWords = rightRaw.split(/\s+/).filter(Boolean)
        if (rightWords.length > 0 && rightWords.length <= 3) {
          // Short right side -> mask it
          answer = rightRaw
          question = `${before}${sentence.slice(sepIndex, sepIndex + sepLen)}____.`
        } else {
          // Long right side -> mask last token on the left
          const leftTokens = leftRaw.split(/\s+/).filter(Boolean)
          if (leftTokens.length === 0) return null
          answer = leftTokens[leftTokens.length - 1].replace(/[,;]$/, '')
          const beforeLeft = leftTokens.slice(0, -1).join(' ')
          const sepWithSpaces = sentence.slice(sepIndex, sepIndex + sepLen)
          question = `${beforeLeft ? beforeLeft + ' ' : ''}____${sepWithSpaces}${after}`
        }
      } else {
        // For patterns like "is used to", "returns", etc., treat right side as answer
        answer = rightRaw
        const sepWithSpaces = sentence.slice(sepIndex, sepIndex + sepLen)
        question = `${before}${sepWithSpaces}____.`
      }
    } else {
      // Fallback: mask last word
      const withoutPunct = sentence.replace(/[.!?]\s*$/, '')
      const lastSpace = withoutPunct.lastIndexOf(' ')
      if (lastSpace === -1) return null
      answer = withoutPunct.slice(lastSpace + 1)
      question = `${withoutPunct.slice(0, lastSpace + 1)}____.`
    }

    if (!answer) return null
    return { question: question.trim(), answer: answer.trim() }
  }

  function startPracticeFromPoints(points) {
    const items =
      (points || [])
        .slice(0, MAX_POINTS_PER_TOPIC)
        .map((p) => buildPracticeItem(p.reminderText))
        .filter(Boolean)
        .slice(0, 2)

    if (!items.length) return
    setPracticeSession({ items, index: 0, showAnswer: false })
  }

  const handlePracticeShowAnswer = () => {
    setPracticeSession((prev) => prev ? { ...prev, showAnswer: true } : prev)
  }

  const handlePracticeNext = () => {
    setPracticeSession((prev) => {
      if (!prev) return prev
      const nextIndex = prev.index + 1
      if (nextIndex >= prev.items.length) {
        // End of practice
        return { ...prev, index: nextIndex, showAnswer: false }
      }
      return { ...prev, index: nextIndex, showAnswer: false }
    })
  }

  const handlePracticeDone = () => {
    setPracticeSession(null)
  }
  /** Returns the index of the first question whose subtopic differs from the question at fromIndex. */
  function findNextSubtopicIndex(fromIndex) {
    const currentSubtopicName = allQuestions[fromIndex]?.subtopic || 'General'
    for (let i = fromIndex + 1; i < allQuestions.length; i++) {
      const st = allQuestions[i]?.subtopic || 'General'
      if (st !== currentSubtopicName) return i
    }
    return allQuestions.length
  }

  /** Returns the index of the first question whose topic differs from the question at fromIndex. */
  function findNextTopicIndex(fromIndex) {
    const currentTopicName = allQuestions[fromIndex]?.topic
    for (let i = fromIndex + 1; i < allQuestions.length; i++) {
      if (allQuestions[i]?.topic !== currentTopicName) return i
    }
    return allQuestions.length
  }

  /** Returns the index of the first question after fromIndex in the same subtopic, or -1 if none. */
  function findNextQuestionInSameSubtopic(fromIndex) {
    const currentTopicName = allQuestions[fromIndex]?.topic
    const currentSubtopicName = allQuestions[fromIndex]?.subtopic || 'General'
    for (let i = fromIndex + 1; i < allQuestions.length; i++) {
      const q = allQuestions[i]
      if (q?.topic !== currentTopicName) return -1
      if ((q?.subtopic || 'General') === currentSubtopicName) return i
    }
    return -1
  }

  const handleOptionChange = (option) => {
    setSelectedOption(option)
  }

  const handleNextQuestion = () => {
    if (lastQuestionWasFallbackRef.current) {
      const correct = selectedOption === question.correct_option
      console.log('[Fallback Result]', correct ? 'correct' : 'incorrect')
      lastQuestionWasFallbackRef.current = null
    }
    // Phase-1: validate answer before moving on
    const correct = selectedOption === question.correct_option
    if (correct) {
      setLastResult('correct')
      console.log('Answer: correct', { questionId: question.id })
    } else {
      setLastResult('incorrect')
      setWrongAttempts((prev) => ({
        ...prev,
        [question.id]: (prev[question.id] ?? 0) + 1,
      }))
      const alreadyRecorded = pointsToRememberRef.current.some((p) => p.questionId === question.id)
      if (!alreadyRecorded) {
        const reminderText = deriveReminderRule(question)
        if (reminderText) {
          pointsToRememberRef.current.push({
            topic: question.topic,
            subtopic: question.subtopic || 'General',
            questionId: question.id,
            reminderText,
          })
        }
      }
      console.log('Answer: incorrect', {
        questionId: question.id,
        wrongCount: (wrongAttempts[question.id] ?? 0) + 1,
      })
    }

    // Update counters for this answer
    const nextAttemptedSubtopic = currentSubtopicStats.attempted + 1
    const nextCorrectSubtopic = currentSubtopicStats.correct + (correct ? 1 : 0)
    const nextAttemptedTopic = currentTopicStats.attempted + 1
    const nextCorrectTopic = currentTopicStats.correct + (correct ? 1 : 0)

    const meta = topicMeta[question.topic]
    const subtopicMeta = meta?.subtopics?.[subtopic]
    const attemptable = subtopicMeta?.attemptableQuestions ?? 0
    const topicAttemptable = meta?.totalAttemptableQuestions ?? 0

    const nextQuestion = allQuestions[currentIndex + 1]
    const nextSubtopic = nextQuestion ? (nextQuestion.subtopic || 'General') : null
    const subtopicChanged = nextQuestion && nextSubtopic !== subtopic

    // Subtopic: clamp attempted/correct to attemptable for skip decisions and logs (internal counters stay raw)
    const clampedSubtopicAttempted = Math.min(nextAttemptedSubtopic, attemptable)
    const clampedSubtopicCorrect = Math.min(nextCorrectSubtopic, attemptable)
    const correctCount = nextCorrectSubtopic
    const shouldSkip =
      attemptable > 0 &&
      clampedSubtopicAttempted >= attemptable &&
      correctCount < Math.ceil(attemptable / 2)
    const nextSubtopicIndex = findNextSubtopicIndex(currentIndex)
    let nextIndex = shouldSkip ? nextSubtopicIndex : currentIndex + 1
    let usedFallback = false

    if (shouldSkip) {
      const key = question.topic + '::' + subtopic
      if (!fallbackUsedRef.current[key]) {
        const fallbackIdx = findNextQuestionInSameSubtopic(currentIndex)
        if (fallbackIdx >= 0) {
          nextIndex = fallbackIdx
          fallbackUsedRef.current[key] = true
          lastQuestionWasFallbackRef.current = true
          usedFallback = true
          console.log('[Fallback Triggered]\nTopic:', question.topic, '\nSubtopic:', subtopic)
        }
      }
    }

    const decisionLabel = usedFallback ? 'fallback' : (shouldSkip ? 'exit-subtopic' : 'continue')

    console.log('[Subtopic Exit Check]\nSubtopic:', subtopic, '\nAttempted:', clampedSubtopicAttempted, '/', attemptable, '\nCorrect:', clampedSubtopicCorrect, '\nDecision:', decisionLabel)

    // Topic completion: once topic attempted >= totalAttemptableQuestions (this click or already), jump to next topic and stop updating/logging topic
    const topicComplete = topicAttemptable > 0 && nextAttemptedTopic >= topicAttemptable
    if (topicComplete) {
      nextIndex = findNextTopicIndex(currentIndex)
      setCurrentTopicStats({ attempted: 0, correct: 0 })
      setCurrentSubtopicStats({ attempted: 0, correct: 0 })
    }

    // Accumulate subtopic result when leaving (skip, subtopic change, or topic complete) - not when serving fallback
    if ((shouldSkip || subtopicChanged || topicComplete) && !usedFallback) {
      topicSubtopicsAccumulatorRef.current[subtopic] = {
        attempted: clampedSubtopicAttempted,
        correct: clampedSubtopicCorrect,
      }
    }

    if (!topicComplete) {
      if (usedFallback) {
        setCurrentSubtopicStats({ attempted: nextAttemptedSubtopic, correct: nextCorrectSubtopic })
      } else if (shouldSkip) {
        setCurrentSubtopicStats({ attempted: 0, correct: 0 })
      } else if (subtopicChanged) {
        setCurrentSubtopicStats({ attempted: 0, correct: 0 })
      } else {
        setCurrentSubtopicStats({
          attempted: nextAttemptedSubtopic,
          correct: nextCorrectSubtopic,
        })
      }
    }

    // Store topic result when leaving topic (complete, natural boundary, or end of quiz)
    const nextQuestionForTopicCheck = allQuestions[nextIndex]
    const topicLeaving = !nextQuestionForTopicCheck || question.topic !== nextQuestionForTopicCheck.topic
    if (topicLeaving) {
      const clampedTopicCorrect = Math.min(nextCorrectTopic, topicAttemptable)
      const subtopicsSnapshot = { ...topicSubtopicsAccumulatorRef.current }
      const pointsForTopic = pointsToRememberRef.current
        .filter((p) => p.topic === question.topic)
        .filter((p, i, arr) => arr.findIndex((x) => x.questionId === p.questionId) === i)
        .filter((p, i, arr) => arr.findIndex((x) => x.reminderText === p.reminderText) === i)
        .slice(0, MAX_POINTS_PER_TOPIC)
      const topicResult = {
        studentId: 'anonymous',
        topic: question.topic,
        attempted: topicAttemptable,
        correct: clampedTopicCorrect,
        accuracy: topicAttemptable > 0 ? Math.round((clampedTopicCorrect / topicAttemptable) * 100) : 0,
        subtopics: subtopicsSnapshot,
        pointsToRemember: pointsForTopic,
      }
      topicResultsRef.current.push(topicResult)
      console.log('[Topic Result Stored]', topicResult)
      topicSubtopicsAccumulatorRef.current = {}
      pointsToRememberRef.current = pointsToRememberRef.current.filter((p) => p.topic !== question.topic)
    }

    // Topic-boundary: reset topic stats when topic changes; clamp to totalAttemptableQuestions (skip if topic already complete)
    if (!topicComplete) {
      const nextQuestionForTopic = allQuestions[nextIndex]
      const topicChanged = nextQuestionForTopic && question.topic !== nextQuestionForTopic.topic
      if (topicChanged) {
        setCurrentTopicStats({ attempted: 0, correct: 0 })
      } else {
        const clampedTopicAttempted = Math.min(nextAttemptedTopic, topicAttemptable)
        const clampedTopicCorrect = Math.min(nextCorrectTopic, topicAttemptable)
        setCurrentTopicStats({ attempted: clampedTopicAttempted, correct: clampedTopicCorrect })
      }
    }

    const nextQuestionForTopic = allQuestions[nextIndex]
    const topicChanged = nextQuestionForTopic && question.topic !== nextQuestionForTopic.topic
    const topicProgressAttempted = topicComplete
      ? Math.min(nextAttemptedTopic, topicAttemptable)
      : (topicChanged ? 0 : Math.min(nextAttemptedTopic, topicAttemptable))
    const topicProgressCorrect = topicComplete
      ? Math.min(nextCorrectTopic, topicAttemptable)
      : (topicChanged ? 0 : Math.min(nextCorrectTopic, topicAttemptable))
    const topicProgressAttemptable = topicComplete ? topicAttemptable : (topicChanged
      ? (topicMeta[nextQuestionForTopic?.topic]?.totalAttemptableQuestions ?? 0)
      : topicAttemptable)

    console.log('[Subtopic Decision]\nSubtopic:', subtopic, '\nAttempted:', clampedSubtopicAttempted, '/', attemptable, '\nCorrect:', clampedSubtopicCorrect, '\nDecision:', decisionLabel)
    console.log('[Subtopic Progress]\nSubtopic:', subtopic, '\nAttempted:', clampedSubtopicAttempted, '/', attemptable, '\nCorrect:', clampedSubtopicCorrect)
    console.log('[Topic Progress]\nAttempted:', topicProgressAttempted, '/', topicProgressAttemptable, '\nCorrect:', topicProgressCorrect)

    // UI-only: when topic naturally completes, show completion screen instead of advancing
    if (topicComplete && topicLeaving) {
      const completedResult = topicResultsRef.current[topicResultsRef.current.length - 1]
      const topicIndex = topicResultsRef.current.length
      const totalTopics = Object.keys(topicMeta).length
      setTopicCompletionScreen({
        topicName: question.topic,
        topicIndex,
        totalTopics,
        completedResult,
        nextIndex,
      })
      setSelectedOption('')
      return
    }

    setCurrentIndex(nextIndex)
    setSelectedOption('')
  }

  const handleContinueToNextTopic = () => {
    if (!topicCompletionScreen) return
    const { nextIndex } = topicCompletionScreen
    setTopicCompletionScreen(null)
    if (nextIndex >= allQuestions.length) {
      setShowFinalSummary(true)
    } else {
      setCurrentIndex(nextIndex)
    }
  }

  const handleExitQuiz = () => {
    setTopicCompletionScreen(null)
    setShowFinalSummary(true)
  }

  // Final Quiz Summary (user exited or finished all topics)
  const shouldShowSummary = showFinalSummary || (!question && topicResultsRef.current.length > 0)
  // Practice mode screen (micro-reinforcement)
  if (practiceSession) {
    const { items, index, showAnswer } = practiceSession

    if (index >= items.length) {
      return (
        <div className="app practice-screen">
          <h1 className="practice-title">Practice complete</h1>
          <p className="practice-message">Good. These concepts will stick better now.</p>
          <button className="btn-primary" onClick={handlePracticeDone}>
            Back
          </button>
        </div>
      )
    }

    const current = items[index]

    return (
      <div className="app practice-screen">
        <h1 className="practice-title">Practice these points</h1>
        <p className="practice-progress">
          Question {index + 1} of {items.length}
        </p>
        <div className="practice-card">
          <p className="practice-question">{current.question}</p>
          {!showAnswer ? (
            <div className="practice-buttons">
              <button className="btn-primary" onClick={handlePracticeShowAnswer}>
                Show answer
              </button>
            </div>
          ) : (
            <>
              <p className="practice-answer"><strong>Answer:</strong> {current.answer}</p>
              <div className="practice-buttons">
                <button className="btn-primary" onClick={handlePracticeNext}>
                  {index + 1 === items.length ? 'Finish' : 'Next'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    )
  }

  if (shouldShowSummary) {
    const results = topicResultsRef.current
    const totalTopicsAttempted = results.length
    const totalAttempted = results.reduce((s, r) => s + r.attempted, 0)
    const totalCorrect = results.reduce((s, r) => s + r.correct, 0)
    const overallAccuracy = totalAttempted > 0 ? Math.round((totalCorrect / totalAttempted) * 100) : 0
    const studentId = results[0]?.studentId ?? 'anonymous'

    return (
      <div className="app summary-screen">
        <h1 className="summary-title">Quiz Summary</h1>
        <p className="summary-student">Student: {studentId}</p>
        <div className="summary-overall">
          <h2>Overall</h2>
          <p>Topics attempted: {totalTopicsAttempted}</p>
          <p>Questions attempted: {totalAttempted}</p>
          <p>Correct: {totalCorrect}</p>
          <p>Accuracy: {overallAccuracy}%</p>
        </div>
        <div className="summary-topics">
          <h2>Per-topic</h2>
          <table className="summary-table">
            <thead>
              <tr>
                <th>Topic</th>
                <th>Attempted</th>
                <th>Correct</th>
                <th>Accuracy</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r) => (
                <tr key={r.topic}>
                  <td>{r.topic}</td>
                  <td>{r.attempted}</td>
                  <td>{r.correct}</td>
                  <td>{r.accuracy}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="summary-points-to-remember">
          <h2>Points to Remember</h2>
          {results.map((r) => {
            const points = (r.pointsToRemember ?? []).slice(0, MAX_POINTS_PER_TOPIC)
            return (
              <div key={r.topic} className="points-topic-block">
                <strong>{r.topic}</strong>
                {points.length > 0 ? (
                  <ul>
                    {points.map((p) => (
                      <li key={p.questionId}>{p.reminderText}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="points-empty">No points to remember for this topic. Well done.</p>
                )}
              </div>
            )
          })}
          {results.some((r) => (r.pointsToRemember ?? []).length > 0) && (
            <button
              className="btn-secondary practice-trigger"
              onClick={() => {
                const allPoints = results.flatMap((r) => r.pointsToRemember ?? [])
                startPracticeFromPoints(allPoints)
              }}
            >
              Practice these points (5 mins)
            </button>
          )}
        </div>
      </div>
    )
  }

  // Topic Completion screen (topic naturally completed)
  if (topicCompletionScreen) {
    const { topicName, topicIndex, totalTopics, completedResult } = topicCompletionScreen
    const points = (completedResult.pointsToRemember ?? []).slice(0, MAX_POINTS_PER_TOPIC)
    return (
      <div className="app topic-completion-screen">
        <h1 className="topic-completion-title">Topic Complete</h1>
        <h2 className="topic-completion-topic">{topicName}</h2>
        <p className="topic-completion-progress">Topic {topicIndex} of {totalTopics} completed</p>
        <div className="topic-completion-stats">
          <p>Attempted: {completedResult.attempted}</p>
          <p>Correct: {completedResult.correct}</p>
          <p>Accuracy: {completedResult.accuracy}%</p>
        </div>
        <div className="topic-completion-points">
          <h3>Points to Remember from this Topic</h3>
          {points.length > 0 ? (
            <ul>
              {points.map((p) => (
                <li key={p.questionId}>{p.reminderText}</li>
              ))}
            </ul>
          ) : (
            <p className="points-empty">No points to remember for this topic. Well done.</p>
          )}
        </div>
        <div className="topic-completion-buttons">
          <button onClick={handleContinueToNextTopic} className="btn-primary" autoFocus>
            Continue to Next Topic
          </button>
          <button onClick={handleExitQuiz} className="btn-secondary">
            Exit Quiz
          </button>
          {points.length > 0 && (
            <button
              onClick={() => startPracticeFromPoints(points)}
              className="btn-secondary practice-trigger"
            >
              Practice these points (5 mins)
            </button>
          )}
        </div>
      </div>
    )
  }

  // End of quiz (natural boundary): handled by shouldShowSummary above
  if (!question) {
    return <div>Loading...</div>
  }

  return (
    <div className="app">
      <h1 className="topic">{question.topic}</h1>
      <p className="subtopic">Subtopic: {subtopic}</p>
      <div className="question-container">
        <h2 className="question-id">{question.id}</h2>
        <p className="question-text">{question.question}</p>
        <div className="options">
          {Object.entries(question.options).map(([key, value]) => (
            <label key={key} className="option-label">
              <input
                type="radio"
                name="answer"
                value={key}
                checked={selectedOption === key}
                onChange={() => handleOptionChange(key)}
              />
              <span className="option-letter">{key}:</span>
              <span className="option-text">{value}</span>
            </label>
          ))}
        </div>
        <button
          onClick={handleNextQuestion}
          disabled={isLastQuestion}
        >
          Next Question
        </button>
        {lastResult && (
          <p className="last-result" aria-live="polite">
            Previous answer: {lastResult === 'correct' ? 'Correct' : 'Incorrect'}
          </p>
        )}
      </div>
    </div>
  )
}

export default App
