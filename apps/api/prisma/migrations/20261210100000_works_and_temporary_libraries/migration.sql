ALTER TYPE "LibraryMode" ADD VALUE 'WORKS';
ALTER TYPE "LibraryMode" ADD VALUE 'TEMPORARY';

ALTER TABLE "EagleAssetOperation" ADD COLUMN "targetMode" "LibraryMode";

CREATE OR REPLACE FUNCTION notify_sekereagle_workspace_changes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE projection text; source text; visibility text; scope record;
BEGIN
  SELECT 'jsonb_build_object(' || string_agg(format('%L,r.%I', name, name), ',') || ')'
    INTO projection FROM unnest(string_to_array(TG_ARGV[1], ',')) name;
  IF TG_OP = 'UPDATE' THEN
    source := format('(SELECT %s AS d FROM changed r EXCEPT SELECT %s AS d FROM previous r)
      UNION (SELECT %s AS d FROM previous r EXCEPT SELECT %s AS d FROM changed r)', projection, projection, projection, projection);
  ELSE source := format('SELECT %s AS d FROM changed r', projection); END IF;
  IF TG_TABLE_NAME='EagleMediaJob' AND TG_OP='UPDATE' THEN
    -- Keep the original global-NOTIFY-lock exemption for forward claims and leases.
    source := 'WITH claims AS MATERIALIZED (
      SELECT n.id FROM changed n JOIN previous o ON o.id=n.id
      WHERE n.status=''PROCESSING'' AND o.status IN (''PENDING'',''PROCESSING'')
        AND n."lockedAt" IS NOT NULL AND (o."lockedAt" IS NULL OR n."lockedAt">=o."lockedAt")
        AND n."availableAt" IS NOT DISTINCT FROM o."availableAt"
        AND n."dependsOnJobId" IS NOT DISTINCT FROM o."dependsOnJobId"
    ), meaningful_new AS (SELECT * FROM changed WHERE id NOT IN (SELECT id FROM claims)),
       meaningful_old AS (SELECT * FROM previous WHERE id NOT IN (SELECT id FROM claims)) ' ||
       replace(replace(source,'FROM changed r','FROM meaningful_new r'),'FROM previous r','FROM meaningful_old r');
  END IF;
  visibility := CASE TG_ARGV[2]
    WHEN 'private' THEN 'false'
    WHEN 'asset' THEN 'NOT (d->>''isPrivate'')::boolean'
    WHEN 'relation' THEN 'a.id IS NOT NULL AND NOT a."isPrivate"'
    WHEN 'analysis' THEN 'a.id IS NOT NULL AND NOT a."isPrivate"'
    WHEN 'operation' THEN 'op.id IS NOT NULL AND NOT op."isPrivate"'
    WHEN 'person' THEN 'a.id IS NOT NULL AND NOT a."isPrivate"'
    WHEN 'separation' THEN 'a.id IS NOT NULL AND NOT a."isPrivate"'
    WHEN 'group' THEN 'a.id IS NOT NULL AND NOT a."isPrivate"'
    WHEN 'agent' THEN 'CASE WHEN jsonb_typeof(d->''scope'')=''array'' THEN NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(d->''scope'') item
      LEFT JOIN "EagleAsset" scoped ON scoped.id=item->>''id''
        AND scoped."ownerId"=d->>''ownerId'' AND scoped."libraryMode"::text=d->>''libraryMode''
      WHERE scoped.id IS NULL OR scoped."isPrivate") ELSE false END'
    ELSE 'NOT coalesce((d->>''isPrivate'')::boolean,false)' END;
  FOR scope IN EXECUTE format('
    WITH delta AS MATERIALIZED (%s)
    SELECT coalesce(d->>''ownerId'',d->>''uploaderId'') AS owner_id,
      d->>''libraryMode'' AS mode, bool_or(%s) AS public
    FROM delta
    LEFT JOIN "EagleAssetColorAnalysis" ca ON %L=''analysis'' AND ca.id=d->>''analysisId''
      AND ca."ownerId"=d->>''ownerId'' AND ca."libraryMode"::text=d->>''libraryMode''
    LEFT JOIN "EagleAssetOperation" op ON %L=''operation'' AND op.id=d->>''operationId''
      AND op."ownerId"=d->>''ownerId'' AND op."libraryMode"::text=d->>''libraryMode''
    LEFT JOIN "EaglePhotoFace" face ON ((%L=''person'' AND face."personId"=d->>''id'')
      OR (%L=''separation'' AND face."personId" IN (d->>''firstId'',d->>''secondId'')))
      AND face."ownerId"=d->>''ownerId'' AND face."libraryMode"::text=d->>''libraryMode'' AND face."isCurrent"
    LEFT JOIN "EaglePhotoGroupMember" member ON %L=''group'' AND member."groupId"=d->>''id''
      AND member."ownerId"=d->>''ownerId'' AND member."libraryMode"::text=d->>''libraryMode''
    LEFT JOIN "EagleAsset" a ON a.id=coalesce(d->>''assetId'',ca."assetId",face."assetId",member."assetId")
      AND a."ownerId"=d->>''ownerId'' AND a."libraryMode"::text=d->>''libraryMode''
    GROUP BY coalesce(d->>''ownerId'',d->>''uploaderId''),d->>''libraryMode''',
    source,visibility,TG_ARGV[2],TG_ARGV[2],TG_ARGV[2],TG_ARGV[2],TG_ARGV[2])
  LOOP
    IF scope.owner_id IS NOT NULL AND scope.mode = ANY(enum_range(NULL::"LibraryMode")::text[]) THEN
      PERFORM pg_notify('sekereagle_workspace_changes',json_build_object(
        'ownerId',scope.owner_id,'libraryMode',scope.mode,
        'kinds',string_to_array(TG_ARGV[0],','),'public',scope.public)::text);
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
