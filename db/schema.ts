import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
export const trips = sqliteTable("trips", {
 id: text("id").primaryKey(), owner: text("owner").notNull(),
 document: text("document").notNull(), revision: integer("revision").notNull(),
 createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
 readToken: text("read_token").notNull(), editToken: text("edit_token").notNull()
}, table => [index("trips_owner_updated").on(table.owner, table.updatedAt)]);

export const travelProfiles = sqliteTable("travel_profiles", {
 userId: text("user_id").primaryKey(),
 entries: text("entries").notNull(),
 revision: integer("revision").notNull(),
 updatedAt: text("updated_at").notNull(),
});

export const tripVotes = sqliteTable("trip_votes", {
 tripId: text("trip_id").notNull().references(() => trips.id),
 itemId: text("item_id").notNull(),
 userId: text("user_id").notNull(),
 selected: integer("selected").notNull().default(1),
 updatedAt: text("updated_at").notNull(),
}, table => [primaryKey({ columns: [table.tripId, table.itemId, table.userId] })]);

export const tripComments = sqliteTable("trip_comments", {
 id: text("id").primaryKey(),
 tripId: text("trip_id").notNull().references(() => trips.id),
 itemId: text("item_id").notNull(),
 author: text("author").notNull(),
 authorLabel: text("author_label").notNull(),
 content: text("content").notNull(),
 status: text("status").notNull().default("open"),
 tripRevision: integer("trip_revision").notNull(),
 createdAt: text("created_at").notNull(),
 updatedAt: text("updated_at").notNull(),
 withdrawnAt: text("withdrawn_at"),
}, table => [index("trip_comments_trip_created").on(table.tripId, table.createdAt)]);

// Public source material is separate from traveler profiles and conversations.
export const knowledgePlaces = sqliteTable("knowledge_places", {
 id: text("id").primaryKey(), city: text("city").notNull(), name: text("name").notNull(), aliases: text("aliases").notNull(),
 province: text("province"), district: text("district"), adcode: text("adcode"), updatedAt: text("updated_at"),
 lng: real("lng"), lat: real("lat"), crs: text("crs"), amapPoiId: text("amap_poi_id"),
 geoStatus: text("geo_status"), geoCheckedAt: text("geo_checked_at"), areaPoi: integer("area_poi").default(0),
}, table => [index("knowledge_places_city_name").on(table.city, table.name), index("knowledge_places_name").on(table.name)]);
export const knowledgeSources = sqliteTable("knowledge_sources", {
 id: text("id").primaryKey(), canonicalUrl: text("canonical_url").notNull(), contentHash: text("content_hash").notNull(),
 version: integer("version").notNull(), isCurrent: integer("is_current").notNull().default(1),
 title: text("title").notNull(), content: text("content").notNull(), documentType: text("document_type").notNull(),
 sourceType: text("source_type").notNull(), author: text("author"), publishedAt: text("published_at"),
 collectedAt: text("collected_at").notNull(), queriedAt: text("queried_at").notNull(),
 validFrom: text("valid_from"), validUntil: text("valid_until"), provenance: text("provenance").notNull(),
 createdAt: text("created_at").notNull(), cloudIndexId: text("cloud_index_id"), cloudFileId: text("cloud_file_id"),
 directoryFileId: text("directory_file_id"), parsedFileId: text("parsed_file_id"), cloudFilename: text("cloud_filename").notNull(),
}, table => [uniqueIndex("knowledge_source_url_hash").on(table.canonicalUrl, table.contentHash), index("knowledge_source_current").on(table.canonicalUrl, table.isCurrent), index("knowledge_source_scope").on(table.isCurrent, table.sourceType, table.id)]);
export const knowledgeSourcePlaces = sqliteTable("knowledge_source_places", {
 sourceId: text("source_id").notNull().references(() => knowledgeSources.id), placeId: text("place_id").notNull().references(() => knowledgePlaces.id),
}, table => [primaryKey({ columns: [table.sourceId, table.placeId] }), index("knowledge_source_places_place").on(table.placeId, table.sourceId)]);
export const knowledgeFacts = sqliteTable("knowledge_facts", {
 id: text("id").primaryKey(), sourceId: text("source_id").notNull().references(() => knowledgeSources.id),
 placeId: text("place_id").notNull().references(() => knowledgePlaces.id), kind: text("kind").notNull(),
 text: text("text").notNull(), quote: text("quote").notNull(), validFrom: text("valid_from"), validUntil: text("valid_until"),
 verification: text("verification").notNull().default("unverified"),
 execution: text("execution"),
 subject: text("subject"),
}, table => [index("knowledge_fact_place_kind").on(table.placeId, table.kind)]);
export const knowledgeImportTasks = sqliteTable("knowledge_import_tasks", {
 id: text("id").primaryKey(), sourceId: text("source_id").notNull().references(() => knowledgeSources.id),
 status: text("status").notNull().default("pending_upload"), stage: text("stage").notNull().default("queued"),
 attempts: integer("attempts").notNull().default(0), error: text("error"), owner: text("owner").notNull(),
 createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, table => [uniqueIndex("knowledge_task_source").on(table.sourceId)]);
export const knowledgeFileParts = sqliteTable("knowledge_file_parts", {
 sourceId: text("source_id").notNull().references(() => knowledgeSources.id), part: integer("part").notNull(), data: text("data").notNull(),
}, table => [primaryKey({ columns: [table.sourceId, table.part] })]);
export const knowledgeSettings = sqliteTable("knowledge_settings", {
 key: text("key").primaryKey(), value: text("value").notNull(), updatedAt: text("updated_at").notNull(),
});
// Reviewed, durable scenic content. Operational values live only in dated queries.
export const scenicProfiles = sqliteTable("scenic_profiles", {
 placeId: text("place_id").primaryKey().notNull().references(() => knowledgePlaces.id),
 schemaVersion: integer("schema_version").notNull(), province: text("province").notNull(),
 name: text("name").notNull(), staticJson: text("static_json").notNull(),
 experienceJson: text("experience_json"), planningJson: text("planning_json"),
 updatedAt: text("updated_at").notNull(), mergedAt: text("merged_at").notNull(),
});
export const scenicDynamicReferences = sqliteTable("scenic_dynamic_references", {
 placeId: text("place_id").notNull().references(() => scenicProfiles.placeId),
 referenceIndex: integer("reference_index").notNull(), topic: text("topic").notNull(),
 officialUrl: text("official_url"), lastCheckedAt: text("last_checked_at"),
 metadataJson: text("metadata_json").notNull().default("{}"),
}, table => [primaryKey({ columns: [table.placeId, table.referenceIndex] }), index("scenic_dynamic_topic").on(table.placeId, table.topic)]);
export const knowledgeChunks = sqliteTable("knowledge_chunks", {
 id: text("id").primaryKey(), sourceId: text("source_id").notNull().references(() => knowledgeSources.id),
 offset: integer("offset").notNull(), endOffset: integer("end_offset").notNull(), content: text("content").notNull(),
}, table => [index("knowledge_chunks_source").on(table.sourceId)]);

// Rebuildable lexical index; original source versions remain in knowledge_sources.
export const knowledgeSearchDocuments = sqliteTable("knowledge_search_documents", {
 chunkId: text("chunk_id").primaryKey().references(() => knowledgeChunks.id, { onDelete: "cascade" }),
 sourceId: text("source_id").notNull().references(() => knowledgeSources.id),
 tokenCount: integer("token_count").notNull(), indexVersion: text("index_version").notNull(),
}, table => [index("knowledge_search_documents_source").on(table.sourceId), index("knowledge_search_documents_version").on(table.indexVersion, table.sourceId, table.tokenCount)]);
export const knowledgeSearchTerms = sqliteTable("knowledge_search_terms", {
 term: text("term").notNull(), chunkId: text("chunk_id").notNull().references(() => knowledgeSearchDocuments.chunkId, { onDelete: "cascade" }),
 tf: integer("tf").notNull(), titleTf: integer("title_tf").notNull(),
}, table => [primaryKey({ columns: [table.term, table.chunkId] }), index("knowledge_search_terms_chunk").on(table.chunkId)]);

// Account identity is separate from itinerary/profile content. Provider ids never come from the client.
export const accounts = sqliteTable("accounts", {
 id: text("id").primaryKey().notNull(), kind: text("kind").notNull().default("member"),
 displayName: text("display_name").notNull().default("旅行者"),
 phoneIdentity: text("phone_identity").unique(), wechatSubject: text("wechat_subject").unique(),
 avatarPreset: text("avatar_preset").default("mango"), avatarData: text("avatar_data"),
 avatarRevision: integer("avatar_revision").notNull().default(0), guestTurns: integer("guest_turns").notNull().default(0),
 createdAt: integer("created_at").notNull(), updatedAt: integer("updated_at").notNull(),
});
export const authSessions = sqliteTable("auth_sessions", {
 tokenHash: text("token_hash").primaryKey().notNull(), userId: text("user_id").notNull().references(() => accounts.id),
 expiresAt: integer("expires_at").notNull(), createdAt: integer("created_at").notNull(),
}, table => [index("auth_sessions_expiry").on(table.expiresAt)]);
export const authChallenges = sqliteTable("auth_challenges", {
 id: text("id").primaryKey().notNull(), phoneIdentity: text("phone_identity").notNull(), codeHash: text("code_hash").notNull(),
 attempts: integer("attempts").notNull().default(0), ready: integer("ready").notNull().default(0),
 consumedAt: integer("consumed_at"), expiresAt: integer("expires_at").notNull(), createdAt: integer("created_at").notNull(),
 purpose: text("purpose").notNull().default("login"), targetUserId: text("target_user_id"),
}, table => [index("auth_challenges_expiry").on(table.expiresAt), index("auth_challenges_phone_purpose").on(table.phoneIdentity, table.purpose, table.createdAt)]);
export const authLimits = sqliteTable("auth_limits", {
 key: text("key").primaryKey().notNull(), count: integer("count").notNull(), expiresAt: integer("expires_at").notNull(),
});
export const authOauthStates = sqliteTable("auth_oauth_states", {
 stateHash: text("state_hash").primaryKey().notNull(), returnTo: text("return_to").notNull(), guestId: text("guest_id"), expiresAt: integer("expires_at").notNull(),
});

export const accountCredentials = sqliteTable("account_credentials", {
 userId: text("user_id").primaryKey().notNull().references(() => accounts.id), username: text("username").notNull().unique(),
 passwordHash: text("password_hash").notNull(), recoveryHash: text("recovery_hash").notNull(), updatedAt: integer("updated_at").notNull(),
});
export const apiLimits = sqliteTable("api_limits", {
 key: text("key").primaryKey().notNull(), count: integer("count").notNull(), expiresAt: integer("expires_at").notNull(),
});
export const standaloneModelUsage = sqliteTable("standalone_model_usage", {
 userId: text("user_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
 dayStart: integer("day_start").notNull(), stage: text("stage").notNull(), model: text("model").notNull(),
 calls: integer("calls").notNull().default(0), unknownCalls: integer("unknown_calls").notNull().default(0),
 promptTokens: integer("prompt_tokens").notNull().default(0), completionTokens: integer("completion_tokens").notNull().default(0),
 cacheHitTokens: integer("cache_hit_tokens").notNull().default(0), totalTokens: integer("total_tokens").notNull().default(0),
 updatedAt: integer("updated_at").notNull(),
}, table => [primaryKey({ columns: [table.userId, table.dayStart, table.stage, table.model] })]);

export const agentJobs = sqliteTable("agent_jobs", {
 id: text("id").primaryKey().notNull(), userId: text("user_id").notNull().references(() => accounts.id),
 requestKey: text("request_key").notNull(), inputHash: text("input_hash").notNull(), status: text("status").notNull().default("queued"),
 stage: text("stage").notNull().default("queued"), leaseToken: text("lease_token"), leaseUntil: integer("lease_until"), cancelRequested: integer("cancel_requested").notNull().default(0),
 createdAt: integer("created_at").notNull(), startedAt: integer("started_at"), finishedAt: integer("finished_at"), updatedAt: integer("updated_at").notNull(),
 errorCode: text("error_code"), errorMessage: text("error_message"), metricsJson: text("metrics_json"), profileMemoryJson: text("profile_memory_json"), totalTokens: integer("total_tokens").notNull().default(0),
}, table => [uniqueIndex("agent_jobs_owner_key").on(table.userId, table.requestKey), index("agent_jobs_owner_created").on(table.userId, table.createdAt), index("agent_jobs_queue").on(table.status, table.createdAt)]);
export const agentJobParts = sqliteTable("agent_job_parts", {
 jobId: text("job_id").notNull().references(() => agentJobs.id), kind: text("kind").notNull(), part: integer("part").notNull(), content: text("content").notNull(),
}, table => [primaryKey({ columns: [table.jobId, table.kind, table.part] })]);
export const agentJobEvents = sqliteTable("agent_job_events", {
 id: integer("id").primaryKey({ autoIncrement: true }), jobId: text("job_id").notNull().references(() => agentJobs.id), eventJson: text("event_json").notNull(), createdAt: integer("created_at").notNull(),
}, table => [index("agent_job_events_job").on(table.jobId, table.id)]);
