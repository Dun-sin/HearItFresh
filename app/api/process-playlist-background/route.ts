import pLimit from "p-limit"
import { processSong } from "@/app/lib/processSong"

export const maxDuration = 60
const CONCURRENCY = 8

export async function POST(req: Request) {
  const { songs } = await req.json()
  
  // return immediately so the caller isn't waiting
  const response = new Response(JSON.stringify({ started: true }), { status: 202 })
  
  const limit = pLimit(CONCURRENCY)
  await Promise.allSettled(
    songs.map((song: Parameters<typeof processSong>[0]) =>
      limit(() => processSong(song)),
    ),
  )
  
  return response
}