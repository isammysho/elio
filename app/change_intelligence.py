def assess_schema_impact(change):
    classification = change.get("classification", "uncertain")
    removed = change.get("removed_fields", [])
    added = change.get("added_fields", [])
    changed = change.get("changed_fields", [])

    if classification == "breaking":
        severity = "critical"
        impact = "Existing integrations may fail because fields were removed or their data types changed."
        actions = [
            "Inspect affected fields in the latest API response.",
            "Check client code that depends on the affected fields.",
            "Update integration mappings before deploying dependent changes.",
            "Contact the API provider if the change was unexpected.",
        ]
    elif classification == "mixed":
        severity = "high"
        impact = "The response contains breaking modifications alongside new fields. Existing integrations may be affected."
        actions = [
            "Review removed and changed fields.",
            "Update dependent parsers and validation rules.",
            "Review newly introduced fields for useful functionality.",
            "Run integration tests before deployment.",
        ]
    elif classification == "non_breaking":
        severity = "low"
        impact = "New response fields were detected. Existing integrations are less likely to break if they tolerate additional fields."
        actions = [
            "Review newly introduced fields.",
            "Update internal documentation if the fields are relevant.",
            "Check whether downstream systems can use the new data.",
        ]
    else:
        severity = "unknown"
        impact = "A response structure change was detected, but its compatibility impact could not be determined confidently."
        actions = [
            "Compare the previous and current response structures.",
            "Inspect the affected endpoint manually.",
            "Run integration tests before assuming compatibility.",
        ]

    return {
        "severity": severity,
        "classification": classification,
        "impact": impact,
        "affected_fields": {
            "removed": removed,
            "added": added,
            "changed": changed,
        },
        "recommended_actions": actions,
        "assessment_note": (
            "This assessment is based on observed response structure changes. "
            "Actual downstream impact depends on client implementation."
        ),
    }
