import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ah } from '../utils/asyncHandler.js';
import { chatLimiter } from '../middleware/rateLimit.js';
import { handleMessage } from '../services/chatService.js';
import { clearHistory, listMessages } from '../services/chatRepo.js';
import { AiUnavailableError, transcribeAudio } from '../services/geminiService.js';
import { refund, settleSpend, spend } from '../services/walletService.js';
import { getUserById } from '../services/userService.js';
import { getLanguages } from '../services/lookupService.js';
import { AppError } from '../utils/errors.js';

const router = Router();
router.use('/chat', chatLimiter);

const messageSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  inputMode: z.enum(['text', 'voice']).default('text'),
  roleMode: z.enum(['auto', 'friend', 'assistant', 'teacher', 'parent', 'mentor', 'doctor']).default('auto'),
});

router.post(
  '/chat/message',
  ah(async (req, res) => res.json(await handleMessage(req.auth.userId, messageSchema.parse(req.body)))),
);

router.get(
  '/chat/messages',
  ah(async (req, res) => res.json(await listMessages(req.auth.userId))),
);

router.delete(
  '/chat/messages',
  ah(async (req, res) => {
    await clearHistory(req.auth.userId);
    res.status(204).end();
  }),
);

// Voice fallback only (browser Web Speech API is tried first). Audio is held in memory for this
// request and never stored (guardrail 5).
const transcribeSchema = z.object({
  audio: z.string().min(100).max(1_500_000), // base64, ~1 MB ≈ 30–60 s of compressed speech
  mimeType: z.enum(['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/aac']),
});

router.post(
  '/chat/transcribe',
  ah(async (req, res) => {
    const { audio, mimeType } = transcribeSchema.parse(req.body);
    const user = await getUserById(req.auth.userId);
    const key = `voice:${randomUUID()}`;
    const wallet = await spend(user.id, 'voice_transcription', null, key);
    let text;
    let usage = null;
    try {
      const languageName =
        (await getLanguages()).find((l) => l.code === user.preferred_language)?.english_name ?? 'English';
      text = await transcribeAudio({
        audioBase64: audio,
        mimeType,
        languageName,
        userId: user.id,
        onUsage: (u) => {
          usage = u;
        },
      });
    } catch (err) {
      await refund(key);
      if (err instanceof AiUnavailableError)
        throw new AppError(503, 'AI_UNAVAILABLE', 'Voice is resting, please type instead.');
      throw err;
    }
    if (!text) {
      await refund(key);
      throw new AppError(422, 'NO_SPEECH', 'No speech detected, please try again.');
    }
    await settleSpend(key, wallet, usage);
    res.json({ text });
  }),
);

export default router;
