[CmdletBinding()]
param(
    [string]$BuildRoot,
    [string]$CacheVolume
)

# Retained argument names allow old callers to fail immediately without a prompt.
# Do not clone, allocate a volume, or run the retired per-run source/cache builder.
# This old harness is not interchangeable with the current resident candidate.
throw [System.InvalidOperationException]::new(
    'NEGI_LEGACY_UNBOUNDED_BUILD_DISABLED: this build entrypoint is retired. ' +
    'Use the reviewed offline build packet under D:\NegiTeamsBuild with ' +
    'docker-build-budget-v45-20261016\RUN-POLICY.json. ' +
    'Source and helper manifests must be reviewed before the guarded build. ' +
    'No files, volumes, credentials, or runtime registrations were changed.'
)
