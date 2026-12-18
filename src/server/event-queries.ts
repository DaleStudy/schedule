import { eq } from 'drizzle-orm'
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core'
import * as schema from '../db/schema'

const { events, participants, availabilitySlots } = schema

type Db = BaseSQLiteDatabase<'sync' | 'async', unknown, typeof schema>

// 참여자 페이지용 조회: 관리자 토큰과 주최자 이메일은 내보내지 않는다
export async function findPublicEvent(db: Db, eventId: string) {
  const event = await db.query.events.findFirst({
    where: eq(events.id, eventId),
    columns: { adminToken: false, organizerEmail: false },
  })
  if (!event) return null

  const eventParticipants = await db.query.participants.findMany({
    where: eq(participants.eventId, eventId),
  })

  const allSlots = await db.query.availabilitySlots.findMany({
    where: eq(availabilitySlots.eventId, eventId),
  })

  // 슬롯에 참여자 이름 매핑
  const participantMap = new Map(
    eventParticipants.map((p) => [p.id, p.name]),
  )

  return {
    ...event,
    participants: eventParticipants.map((p) => ({
      id: p.id,
      name: p.name,
      respondedAt: p.respondedAt,
      timezone: p.timezone,
    })),
    slots: allSlots.map((s) => ({
      participantName: participantMap.get(s.participantId) ?? '',
      startAt: s.startAt,
      endAt: s.endAt,
      status: s.status,
    })),
  }
}

// 이메일로 주최·참여한 모임 목록 조회: 이메일만으로는 관리자 권한을 줄 수 없으므로 토큰은 내보내지 않는다
export async function findMyEvents(db: Db, email: string) {
  if (!email) return []

  const eventFields = {
    id: events.id,
    title: events.title,
    status: events.status,
    eventDateStart: events.eventDateStart,
    eventDateEnd: events.eventDateEnd,
    responseDeadlineAt: events.responseDeadlineAt,
    confirmedStart: events.confirmedStart,
    confirmedEnd: events.confirmedEnd,
    createdAt: events.createdAt,
  }

  // 주최자 이벤트
  const organizerEvents = await db
    .select(eventFields)
    .from(events)
    .where(eq(events.organizerEmail, email))
    .all()

  // 참여자 이벤트
  const participantRows = await db
    .select(eventFields)
    .from(participants)
    .innerJoin(events, eq(participants.eventId, events.id))
    .where(eq(participants.email, email))
    .all()

  const organizerIds = new Set(organizerEvents.map((e) => e.id))

  const results = [
    ...organizerEvents.map((e) => ({ ...e, role: 'admin' as const })),
    ...participantRows
      .filter((e) => !organizerIds.has(e.id))
      .map((e) => ({ ...e, role: 'participant' as const })),
  ]

  results.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return results
}
