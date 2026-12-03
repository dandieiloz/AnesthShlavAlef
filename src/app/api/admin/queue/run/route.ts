import { NextResponse } from "next/server";
import { auth, isEmailBlocked } from "@/lib/auth";
import { runGenerationJob } from "@/lib/run-generation-job";

// A job is retrieval + Flash (+ Pro fallback, + insufficient-evidence retry);
// slow ones take ~4 minutes.
export const maxDuration = 300;

/**
 * Run one answer-generation job. The queue page calls this with fetch so
 * several jobs can run at once; Server Actions called from the client are
 * executed one at a time.
 */
export async function POST(request: Request) {
  // Admin guard (JSON 401/403 instead of a redirect, since this is fetched).
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (await isEmailBlocked(session.user.email)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if ((session.user as { role?: string }).role !== "ADMIN") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let jobId: unknown;
  try {
    ({ jobId } = await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  if (typeof jobId !== "number" || !Number.isInteger(jobId)) {
    return NextResponse.json({ error: "jobId must be an integer" }, { status: 400 });
  }

  return NextResponse.json(await runGenerationJob(jobId));
}
