import { db } from '../db.js';
import { AppError, fromDbError, unwrap } from '../utils/errors.js';
import { getUserById } from './userService.js';
import { preFilter, getHelplines, recordSafetyEvent } from './safetyService.js';
import { checkMatchMessage } from './moderationService.js';

const rpc = async (fn, args) => {
  const { data, error } = await db().rpc(fn, args);
  if (error) {
    if (error.message?.includes('INSUFFICIENT_POINTS')) {
      let needed = 10;
      try {
        needed = JSON.parse(error.details ?? '{}').needed ?? needed;
      } catch {
        /* default */
      }
      throw new AppError(402, 'INSUFFICIENT_POINTS', 'Not enough points', { needed });
    }
    throw fromDbError(error);
  }
  return data;
};

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------
export async function createRequest(userId, myIntentId, theirIntentId) {
  const r = await rpc('create_match_request', {
    p_user_id: userId,
    p_my_intent: myIntentId,
    p_their_intent: theirIntentId,
  });
  return { id: r.id, status: r.status };
}

export async function acceptRequest(userId, requestId) {
  const r = await rpc('accept_match_request', { p_user_id: userId, p_request_id: requestId });
  if (r.status === 'requester_cannot_pay') {
    throw new AppError(
      409,
      'REQUESTER_CANNOT_PAY',
      'The other person needs to top up before the chat can open. We have let them know.',
    );
  }
  return { status: r.status, roomId: r.room_id };
}

export async function respondRequest(userId, requestId, action) {
  await rpc('respond_match_request', { p_user_id: userId, p_request_id: requestId, p_action: action });
  return { status: action === 'decline' ? 'declined' : 'cancelled' };
}

const REQ_SELECT =
  'id, status, created_at, requester_id, responder_id, need:physical_intents!match_requests_need_intent_id_fkey(id, title, kind), offer:physical_intents!match_requests_offer_intent_id_fkey(id, title, kind), requester:users!match_requests_requester_id_fkey(pi_username, reputation_score), responder:users!match_requests_responder_id_fkey(pi_username, reputation_score), room:match_rooms(id, status)';

const shapeRequest = (r, userId) => {
  const incoming = r.responder_id === userId;
  const other = incoming ? r.requester : r.responder;
  const room = Array.isArray(r.room) ? r.room[0] : r.room;
  return {
    id: r.id,
    status: r.status,
    createdAt: r.created_at,
    direction: incoming ? 'incoming' : 'outgoing',
    otherUsername: other?.pi_username,
    otherReputation: other?.reputation_score,
    need: r.need ? { id: r.need.id, title: r.need.title } : null,
    offer: r.offer ? { id: r.offer.id, title: r.offer.title } : null,
    roomId: room?.id ?? null,
  };
};

export async function listRequests(userId) {
  const rows = unwrap(
    await db()
      .from('match_requests')
      .select(REQ_SELECT)
      .or(`requester_id.eq.${userId},responder_id.eq.${userId}`)
      .in('status', ['pending', 'accepted'])
      .order('created_at', { ascending: false })
      .limit(50),
  );
  const all = rows.map((r) => shapeRequest(r, userId));
  return {
    incoming: all.filter((r) => r.direction === 'incoming' && r.status === 'pending'),
    outgoing: all.filter((r) => r.direction === 'outgoing' && r.status === 'pending'),
  };
}

// ---------------------------------------------------------------------------
// Rooms (opt-in chat tied to pi_username accountability; messages retained for reports)
// ---------------------------------------------------------------------------
async function getRoomFor(userId, roomId) {
  const room = unwrap(
    await db()
      .from('match_rooms')
      .select(
        'id, status, created_at, closed_at, user_a, user_b, a:users!match_rooms_user_a_fkey(pi_username, reputation_score), b:users!match_rooms_user_b_fkey(pi_username, reputation_score), request:match_requests(need:physical_intents!match_requests_need_intent_id_fkey(title), offer:physical_intents!match_requests_offer_intent_id_fkey(title))',
      )
      .eq('id', roomId)
      .maybeSingle(),
  );
  if (!room || (room.user_a !== userId && room.user_b !== userId)) {
    throw new AppError(404, 'ROOM_NOT_FOUND', 'Chat not found');
  }
  return room;
}

async function shapeRoom(room, userId) {
  const isA = room.user_a === userId;
  const other = isA ? room.b : room.a;
  const fb = unwrap(
    await db()
      .from('match_feedback')
      .select('from_user')
      .eq('room_id', room.id)
      .eq('from_user', userId)
      .maybeSingle(),
  );
  return {
    id: room.id,
    status: room.status,
    createdAt: room.created_at,
    otherUserId: isA ? room.user_b : room.user_a,
    otherUsername: other?.pi_username,
    otherReputation: other?.reputation_score,
    needTitle: room.request?.need?.title ?? null,
    offerTitle: room.request?.offer?.title ?? null,
    feedbackGiven: Boolean(fb),
  };
}

export async function getRoom(userId, roomId) {
  return shapeRoom(await getRoomFor(userId, roomId), userId);
}

export async function listRooms(userId) {
  const rows = unwrap(
    await db()
      .from('match_rooms')
      .select(
        'id, status, created_at, user_a, user_b, a:users!match_rooms_user_a_fkey(pi_username), b:users!match_rooms_user_b_fkey(pi_username), request:match_requests(need:physical_intents!match_requests_need_intent_id_fkey(title), offer:physical_intents!match_requests_offer_intent_id_fkey(title))',
      )
      .or(`user_a.eq.${userId},user_b.eq.${userId}`)
      .order('created_at', { ascending: false })
      .limit(50),
  );
  return {
    rooms: rows.map((r) => ({
      id: r.id,
      status: r.status,
      createdAt: r.created_at,
      otherUsername: (r.user_a === userId ? r.b : r.a)?.pi_username,
      needTitle: r.request?.need?.title ?? null,
      offerTitle: r.request?.offer?.title ?? null,
    })),
  };
}

/** Polling (every 5 s while the room is open): messages after the given id. */
export async function listMessages(userId, roomId, after = 0) {
  await getRoomFor(userId, roomId);
  const rows = unwrap(
    await db()
      .from('match_messages')
      .select('id, sender_id, content, flagged, created_at')
      .eq('room_id', roomId)
      .gt('id', after)
      .order('id')
      .limit(200),
  );
  return {
    messages: rows.map((m) => ({
      id: m.id,
      mine: m.sender_id === userId,
      content: m.content,
      flagged: m.flagged,
      createdAt: m.created_at,
    })),
  };
}

export async function sendMessage(userId, roomId, content) {
  const room = await getRoomFor(userId, roomId);
  if (room.status !== 'open') throw new AppError(409, 'ROOM_NOT_OPEN', 'This chat is closed.');
  const text = content.trim();
  const check = checkMatchMessage(text);
  if (check.blocked) {
    throw new AppError(
      422,
      'MESSAGE_BLOCKED',
      'For your safety, messages about payments, Pi transfers, fees or passwords cannot be sent.',
    );
  }
  const row = unwrap(
    await db()
      .from('match_messages')
      .insert({ room_id: roomId, sender_id: userId, content: text, flagged: check.warn })
      .select('id, content, flagged, created_at')
      .single(),
  );
  let crisis = null;
  const pre = preFilter(text);
  if (pre.level === 'crisis') {
    await recordSafetyEvent(userId, 'crisis', pre.category, 'match_room');
    const user = await getUserById(userId);
    crisis = { helplines: await getHelplines(user?.country) };
  }
  return {
    message: {
      id: row.id,
      mine: true,
      content: row.content,
      flagged: row.flagged,
      createdAt: row.created_at,
    },
    warning: check.warn ? 'contact_shared' : null,
    crisis,
  };
}

export async function finishRoom(userId, roomId, action) {
  await rpc('finish_match_room', { p_user_id: userId, p_room_id: roomId, p_action: action });
  return { status: action === 'complete' ? 'completed' : 'closed' };
}

export async function leaveFeedback(userId, roomId, rating, tag) {
  await rpc('leave_match_feedback', {
    p_user_id: userId,
    p_room_id: roomId,
    p_rating: rating,
    p_tag: tag ?? null,
  });
  return { ok: true };
}

export async function blockUser(userId, blockedId) {
  await rpc('block_user', { p_user_id: userId, p_blocked: blockedId });
  return { blocked: true };
}

/** Reports on users, intents and match messages (articles are handled by the feed service). */
export async function reportTarget(userId, { targetType, targetId, reason, details }) {
  const r = await rpc('report_target', {
    p_reporter: userId,
    p_type: targetType,
    p_target_id: targetId,
    p_reason: reason,
    p_details: details ?? null,
  });
  return { status: r.status, roomFrozen: Boolean(r.room_frozen) };
}
