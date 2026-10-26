-- MB-7 saved SQL (21/12 section 1 M-11): boards shared into a conversation per board with items,
-- and the share of board cards the recipient opened (B-06). Read-only. Shares come from
-- `board_shares`; opens from the server event `shared_board_opened` (MB-3).
WITH with_items AS (
  SELECT b.id FROM boards b
   WHERE b.deleted_at IS NULL AND EXISTS (SELECT 1 FROM board_items bi WHERE bi.board_id = b.id)
), shares AS (
  SELECT bs.board_id, bs.conversation_id FROM board_shares bs
   WHERE bs.kind = 'conversation' AND bs.created_at > now() - interval '28 days'
)
SELECT (SELECT count(*) FROM with_items)                                   AS boards_with_items,
       (SELECT count(*) FROM shares)                                       AS shares_28d,
       (SELECT count(*) FROM shares s WHERE EXISTS (
          SELECT 1 FROM analytics_events e
           WHERE e.name = 'shared_board_opened' AND e.entity_id = s.board_id
             AND e.props->>'conversation_id' = s.conversation_id::text)) AS shares_opened;
