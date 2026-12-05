import { db } from "@/lib/db";
import { requireCompletedProfile } from "@/lib/auth";
import { notFound } from "next/navigation";
import Link from "next/link";
import { AnswerExplanation, type EvidenceCitationDisplay } from "@/components/AnswerExplanation";
import { ReportAnswerForm } from "@/components/ReportAnswerForm";
import { QuestionImage } from "@/components/QuestionImage";
import { QuestionVideo } from "@/components/QuestionVideo";
import { CommentItem } from "@/components/CommentItem";
import { SubmitButton } from "@/components/SubmitButton";
import { BookmarkButton } from "./BookmarkButton";
import { AdminQuestionPanel } from "./AdminQuestionPanel";
import { postCommentAction } from "@/app/(user)/actions";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { ArrowRight, BookOpen, MessageSquare, MessagesSquare } from "lucide-react";
import { BackLink } from "@/components/BackLink";
import { RetestOptions } from "@/components/retest/RetestOptions";
import { HideAnswersSwitch } from "@/components/retest/HideAnswersSwitch";
import { getLocale, getContentLocale } from "@/lib/locale";
import { getDictionary } from "@/lib/i18n";
import { getTranslatedFields } from "@/lib/translate";
import { assertCanAccessQuestion } from "@/lib/plan";
import { getAnswerDistribution } from "@/lib/answer-distribution";
import { QuestionStem } from "@/components/QuestionStem";
import { effectiveAcceptedAnswers } from "@/lib/question-availability";

const OPTION_KEYS = ["A", "B", "C", "D"] as const;

export default async function HistoryQuestionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const me = await requireCompletedProfile();
  const { id } = await params;
  const { error } = await searchParams;
  const questionId = Number(id);
  if (!Number.isFinite(questionId)) notFound();

  // The user must have at least one attempt for this question; otherwise this page is hidden.
  // Admins can view any question to support troubleshooting and content review.
  const userAttemptCount = await db.attempt.count({
    where: { userId: me.id, questionId },
  });
  if (userAttemptCount === 0 && me.role !== "ADMIN") notFound();

  await assertCanAccessQuestion(me, questionId);

  const [uiLocale, contentLocale] = await Promise.all([getLocale(), getContentLocale()]);
  const dict = getDictionary(uiLocale);
  const t = dict.review;
  const letters = t.labels[contentLocale] ?? ["A", "B", "C", "D"];

  const [question, attempts, highlightRows, latestUserReport, comments, bookmark, answerDistribution] = await Promise.all([
    db.question.findUnique({
      where: { id: questionId },
      include: {
        chapter: { select: { number: true, title: true } },
        geminiAnswer: true,
      },
    }),
    db.attempt.findMany({
      where: { userId: me.id, questionId },
      orderBy: { createdAt: "desc" },
      select: { id: true, chosen: true, isCorrect: true, createdAt: true, quizId: true },
    }),
    db.sentenceHighlight.findMany({
      where: { userId: me.id, locale: contentLocale, questionId },
      select: { id: true, questionId: true, section: true, sentenceIndex: true, colorId: true, sentenceHash: true, note: true },
    }),
    db.answerReport.findFirst({
      where: { questionId, userId: me.id },
      orderBy: { createdAt: "desc" },
      select: { status: true, adminResponse: true },
    }),
    db.forumReply.findMany({
      where: { thread: { questionId } },
      include: { author: { select: { name: true, image: true, hospitalName: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db.bookmark.findUnique({
      where: { userId_questionId: { userId: me.id, questionId } },
      select: { id: true },
    }),
    getAnswerDistribution(questionId),
  ]);
  const thread = await db.forumThread.findUnique({ where: { questionId }, select: { id: true } });
  const tp = dict.questionPage;
  const tm = dict.myQuestions;
  const dateFormatter = new Intl.DateTimeFormat(uiLocale === "he" ? "he-IL" : "en-US", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Asia/Jerusalem",
  });
  const uiDir = uiLocale === "he" ? "rtl" : "ltr";
  const contentDir = contentLocale === "he" ? "rtl" : "ltr";

  if (!question) notFound();

  const qT = await getTranslatedFields(
    "Question",
    String(question.id),
    {
      stem: question.stem,
      optionA: question.optionA,
      optionB: question.optionB,
      optionC: question.optionC,
      optionD: question.optionD,
      chapterTitle: question.chapter.title,
    },
    contentLocale,
  );
  const optionTexts = [qT.optionA, qT.optionB, qT.optionC, qT.optionD];
  const correctAnswer = question.geminiAnswer?.correctAnswer ?? question.correctAnswer;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <BackLink fallbackHref="/my-questions" label={dict.common.back} dir={uiDir} />
        <HideAnswersSwitch label={tm.hideAnswers} />
      </div>

      <Card>
        <CardContent className="p-4 space-y-3" dir={contentDir}>
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="text-xs shrink-0">
              {dict.common.chapter} {question.chapter.number}
            </Badge>
            <span className="text-xs text-muted-foreground line-clamp-1">
              {qT.chapterTitle}
            </span>
            {question.source && (
              <span className="text-xs text-muted-foreground">· {question.source}</span>
            )}
            <div className="ms-auto">
              <BookmarkButton
                questionId={question.id}
                initialBookmarked={bookmark !== null}
                labels={{
                  add: t.addBookmark,
                  remove: t.removeBookmark,
                  bookmarked: t.bookmarked,
                  bookmark: t.bookmark,
                }}
              />
            </div>
          </div>

          <QuestionStem stem={qT.stem} notInEdition={question.notInEdition} className="text-base font-medium leading-relaxed" />

          <QuestionImage url={question.imageUrl} alt={question.imageAlt} />
          <QuestionVideo url={question.videoUrl} />

          <RetestOptions
            questionId={question.id}
            dir={contentDir}
            correctKeys={[...new Set([correctAnswer, ...effectiveAcceptedAnswers(question)].filter((k): k is "A" | "B" | "C" | "D" => !!k))]}
            options={OPTION_KEYS.map((k, idx) => ({ key: k, letter: letters[idx], text: optionTexts[idx] }))}
            labels={{
              pickAnswer: tm.pickAnswer,
              tryAgain: tm.tryAgain,
              correct: tm.retestCorrect,
              wrong: tm.retestWrong,
            }}
          >
            {question.geminiAnswer ? (
              <>
                <Separator className="opacity-40" />
                <div className="flex items-center gap-1.5 text-xs font-medium text-primary">
                  <BookOpen className="h-3.5 w-3.5 shrink-0" />
                  {t.detailedExplanation}
                </div>
                <AnswerExplanation
                  explanation={question.geminiAnswer.explanation}
                  evidenceCitations={question.geminiAnswer.evidenceCitations as EvidenceCitationDisplay[] | null}
                  whyOthersWrong={question.geminiAnswer.whyOthersWrong}
                  correctAnswer={question.geminiAnswer.correctAnswer}
                  acceptedAnswers={effectiveAcceptedAnswers(question)}
                  userChoice={attempts[0]?.chosen ?? undefined}
                  options={[
                    { key: "A", text: question.optionA },
                    { key: "B", text: question.optionB },
                    { key: "C", text: question.optionC },
                    { key: "D", text: question.optionD },
                  ]}
                  insufficientEvidence={question.geminiAnswer.insufficientEvidence}
                  explanationImageUrl={question.geminiAnswer.explanationImageUrl}
                  explanationImageAlt={question.geminiAnswer.explanationImageAlt}
                  locale={contentLocale}
                  questionId={question.id}
                  highlights={highlightRows}
                  highlightT={dict.highlights}
                  answerDistribution={answerDistribution}
                />
              </>
            ) : (
              <p className="text-sm italic text-muted-foreground">{tp.noExplanation}</p>
            )}
          </RetestOptions>

          {question.geminiAnswer && (
            <ReportAnswerForm
              questionId={question.id}
              latestReport={latestUserReport ? { status: latestUserReport.status, adminResponse: latestUserReport.adminResponse } : null}
              labels={{
                reportButton: t.reportButton,
                reportHint: t.reportHint,
                reportFieldLabel: t.reportFieldLabel,
                reportPlaceholder: t.reportPlaceholder,
                reportMinHint: t.reportMinHint,
                sendReport: t.sendReport,
                reportThanks: t.reportThanks,
                pendingReport: t.pendingReport,
                reportRespondedBadge: t.reportRespondedBadge,
                reportClosedBadge: t.reportClosedBadge,
                reportResponseHeader: t.reportResponseHeader,
              }}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4 space-y-2">
          <h2 className="text-sm font-semibold flex items-center gap-1.5">
            <MessageSquare className="h-3.5 w-3.5 shrink-0" />
            {dict.quiz.comments}
            {comments.length > 0 && (
              <span className="ms-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold">
                {comments.length}
              </span>
            )}
          </h2>
          {thread && (
            <Link
              href={`/forum/${thread.id}`}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
            >
              <MessagesSquare className="h-3.5 w-3.5" />
              {dict.quiz.viewInForum}
            </Link>
          )}
          {comments.length === 0 ? (
            <p className="text-xs text-muted-foreground">{dict.quiz.noComments}</p>
          ) : (
            <ul className="space-y-2">
              {comments.map((c) => (
                <li key={c.id}>
                  <CommentItem comment={c} meId={me.id} meRole={me.role} locale={uiLocale} />
                </li>
              ))}
            </ul>
          )}
          <form action={postCommentAction} className="space-y-2 pt-2">
            <input type="hidden" name="questionId" value={question.id} />
            <Textarea
              name="body"
              required
              rows={2}
              placeholder={dict.quiz.writeComment}
              className="text-sm"
            />
            <SubmitButton variant="secondary" size="sm" className="gap-2">
              <ArrowRight className="h-3.5 w-3.5" />
              {dict.quiz.postComment}
            </SubmitButton>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4 space-y-2">
          <h2 className="text-sm font-semibold">{tp.myAttempts} ({attempts.length})</h2>
          {attempts.length === 0 ? (
            <p className="text-xs text-muted-foreground italic">{tp.noAttempts}</p>
          ) : (
          <ul className="divide-y">
            {attempts.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="text-muted-foreground">
                  {dateFormatter.format(a.createdAt)}
                </span>
                <span className="font-mono text-xs">{tp.youChose}: {letters[OPTION_KEYS.indexOf(a.chosen)] ?? a.chosen}</span>
                {a.isCorrect ? (
                  <span className="text-xs rounded px-2 py-0.5 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-300">
                    {tp.correct}
                  </span>
                ) : (
                  <span className="text-xs rounded px-2 py-0.5 bg-rose-100 dark:bg-rose-900/30 text-rose-800 dark:text-rose-300">
                    {tp.wrong}
                  </span>
                )}
                {a.quizId !== null ? (
                  <Link
                    href={`/quiz/${a.quizId}/review`}
                    className="text-xs text-primary hover:underline"
                  >
                    {tp.quizN(a.quizId)}
                  </Link>
                ) : (
                  <span className="text-xs text-muted-foreground">{tp.outsideQuiz}</span>
                )}
              </li>
            ))}
          </ul>
          )}
        </CardContent>
      </Card>

      {me.role === "ADMIN" && (
        <AdminQuestionPanel questionId={questionId} error={error} />
      )}
    </div>
  );
}
