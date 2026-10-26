-- MB-7 saved SQL (21/12 section 1 M-04): boards created per member who has a board, and the share
-- of board owners who open a board again 7 and 28 days after creating their first. Read-only.
-- Creation is read from `boards.created_at`; opens from `board_opened` (client, B-02).
WITH owners AS (
  SELECT owner_user_id AS uid, min(created_at) AS first_board, count(*) AS boards
    FROM boards WHERE deleted_at IS NULL GROUP BY 1
), opens AS (
  SELECT user_id AS uid, occurred_at FROM analytics_events WHERE name = 'board_opened'
)
SELECT count(*)                                                             AS members_with_boards,
       round(avg(boards), 2)                                                AS boards_per_member,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM opens o WHERE o.uid = owners.uid
                          AND o.occurred_at BETWEEN first_board + interval '1 day'
                                                AND first_board + interval '7 days'))
                                                                            AS returned_within_7d,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM opens o WHERE o.uid = owners.uid
                          AND o.occurred_at BETWEEN first_board + interval '1 day'
                                                AND first_board + interval '28 days'))
                                                                            AS returned_within_28d
  FROM owners;
