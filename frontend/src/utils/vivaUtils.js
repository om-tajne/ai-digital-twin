export function computeVivaResultsSummary(
  transcript,
  timeElapsedSeconds = 0,
  questionCount = 0,
  serverSummary = null
) {
  const safeTranscript = Array.isArray(transcript) ? transcript : []
  const pairedCount = safeTranscript.length
  const scores = safeTranscript.map((item) => {
    const raw = item?.score ?? item?.evaluation?.score ?? 0
    const n = Number(raw)
    return Number.isFinite(n) ? Math.max(0, Math.min(10, n)) : 0
  })

  const averageScore = pairedCount
    ? Number((scores.reduce((a, b) => a + b, 0) / pairedCount).toFixed(1))
    : 0

  const accuracy =
    typeof serverSummary?.accuracy_percentage === 'number'
      ? serverSummary.accuracy_percentage
      : pairedCount
      ? Math.round((averageScore / 10) * 100)
      : 0

  let correctCount = 0
  let partialCount = 0
  let incorrectCount = 0

  const strengthSet = new Set()
  const improveSet = new Set()
  const weakTopicsSet = new Set()

  for (const item of safeTranscript) {
    const ev = item?.evaluation || {}
    const score = Number(item?.score ?? ev.score ?? 0)
    const verdict =
      item?.verdict ||
      ev.verdict ||
      (score >= 7 ? 'correct' : score >= 4 ? 'partially_correct' : 'incorrect')

    if (verdict === 'correct') {
      correctCount += 1
    } else if (verdict === 'partially_correct') {
      partialCount += 1
    } else {
      incorrectCount += 1
    }

    const topic = String(item?.category || item?.topic || '').trim()
    if (verdict !== 'correct' && topic && topic !== 'General') {
      weakTopicsSet.add(topic)
    }

    const itemStrengths = Array.isArray(item?.strengths)
      ? item.strengths
      : Array.isArray(ev.strengths)
      ? ev.strengths
      : []
    for (const s of itemStrengths) {
      const clean = String(s || '').trim()
      if (clean) strengthSet.add(clean)
    }

    const itemImprove = Array.isArray(item?.areasToImprove)
      ? item.areasToImprove
      : Array.isArray(ev.areas_to_improve)
      ? ev.areas_to_improve
      : []
    for (const a of itemImprove) {
      const clean = String(a || '').trim()
      if (clean) improveSet.add(clean)
    }
  }

  const weakTopics =
    Array.isArray(serverSummary?.weak_topics) && serverSummary.weak_topics.length
      ? serverSummary.weak_topics
      : Array.from(weakTopicsSet)

  const strengths =
    Array.isArray(serverSummary?.strengths) && serverSummary.strengths.length
      ? serverSummary.strengths
      : Array.from(strengthSet).slice(0, 5)

  const areasToImprove =
    Array.isArray(serverSummary?.areas_to_improve) && serverSummary.areas_to_improve.length
      ? serverSummary.areas_to_improve
      : Array.from(improveSet).slice(0, 6)

  if (weakTopics.length > 0 && areasToImprove.length < 6) {
    const topicHint = `Focus revision on: ${weakTopics.slice(0, 4).join(', ')}.`
    if (!areasToImprove.includes(topicHint)) {
      areasToImprove.push(topicHint)
    }
  }

  const performanceLabel =
    serverSummary?.performance_label ||
    (pairedCount === 0
      ? 'No Attempts'
      : averageScore >= 8
      ? 'Strong Conceptual Grasp'
      : averageScore >= 6
      ? 'Solid Conceptual Base'
      : averageScore >= 4
      ? 'Developing Understanding'
      : 'Needs Focused Revision')

  return {
    accuracy,
    averageScore,
    correctCount,
    partialCount,
    incorrectCount,
    performanceLabel,
    strengths,
    areasToImprove,
    weakTopics,
    reviewedCount: pairedCount,
    sourceQuestionCount: questionCount || pairedCount,
    timeElapsedSeconds: Math.max(0, Math.floor(timeElapsedSeconds || 0)),
    transcript: safeTranscript,
  }
}
