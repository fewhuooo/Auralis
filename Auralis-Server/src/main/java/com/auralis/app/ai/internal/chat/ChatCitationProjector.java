package com.auralis.app.ai.internal.chat;

import com.auralis.app.ai.ChatCitationView;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/** Projects public source-level citations from private attempt evidence without exposing chunk ids or excerpts. */
public final class ChatCitationProjector {

    private static final int MAX_CITATIONS = 12;
    private final ChatPrivateToolEvidenceCodec evidenceCodec;
    private final ObjectMapper mapper;

    public ChatCitationProjector(ObjectMapper mapper) {
        this.mapper = Objects.requireNonNull(mapper);
        this.evidenceCodec = new ChatPrivateToolEvidenceCodec(this.mapper);
    }

    public List<ChatCitationView> projectFromJson(String privateToolEvidenceJson) {
        if (privateToolEvidenceJson == null || privateToolEvidenceJson.isBlank()) {
            return List.of();
        }
        try {
            return project(evidenceCodec.decode(privateToolEvidenceJson));
        } catch (RuntimeException ignored) {
            return List.of();
        }
    }

    public List<ChatCitationView> project(List<ChatToolEvidence> evidence) {
        if (evidence == null || evidence.isEmpty()) {
            return List.of();
        }
        Map<UUID, String> catalogTitles = collectCatalogTitles(evidence);
        Map<UUID, ChatCitationView> cited = new LinkedHashMap<>();
        for (ChatToolEvidence entry : evidence) {
            if (entry == null || !"COMPLETED".equals(entry.status())) {
                continue;
            }
            JsonNode root = parseTree(entry.resultJson());
            if (root == null || root.isMissingNode() || root.isNull()) {
                continue;
            }
            switch (entry.toolName()) {
                case "search" -> collectFromSearch(root, catalogTitles, cited);
                case "read_source_excerpt" -> addCitation(
                        parseUuid(root.path("sourceId").asText("")),
                        normalizeTitle(root.path("title").asText("")),
                        catalogTitles,
                        cited);
                case "read_source_overview" -> {
                    String status = root.path("status").asText("");
                    if (!"UNAVAILABLE".equals(status) && !"STALE".equals(status)) {
                        UUID sourceId = parseUuid(root.path("sourceId").asText(""));
                        String title = extractOverviewHeadingTitle(root.path("overview").asText(""));
                        addCitation(sourceId, title, catalogTitles, cited);
                    }
                }
                default -> {
                    // Tool does not cite source content directly.
                }
            }
            if (cited.size() >= MAX_CITATIONS) {
                break;
            }
        }
        return cited.isEmpty() ? List.of() : List.copyOf(cited.values());
    }

    private void collectFromSearch(JsonNode root, Map<UUID, String> catalogTitles, Map<UUID, ChatCitationView> cited) {
        JsonNode items = root.path("evidence");
        if (!items.isArray()) {
            return;
        }
        for (JsonNode item : items) {
            addCitation(
                    parseUuid(item.path("sourceId").asText("")),
                    normalizeTitle(item.path("title").asText("")),
                    catalogTitles,
                    cited);
            if (cited.size() >= MAX_CITATIONS) {
                return;
            }
        }
    }

    private Map<UUID, String> collectCatalogTitles(List<ChatToolEvidence> evidence) {
        Map<UUID, String> titles = new LinkedHashMap<>();
        for (ChatToolEvidence entry : evidence) {
            if (entry == null || !"COMPLETED".equals(entry.status()) || !"list_sources".equals(entry.toolName())) {
                continue;
            }
            JsonNode root = parseTree(entry.resultJson());
            if (root == null || !root.path("items").isArray()) {
                continue;
            }
            for (JsonNode item : root.path("items")) {
                UUID sourceId = parseUuid(item.path("sourceId").asText(""));
                String title = normalizeTitle(item.path("title").asText(""));
                if (sourceId != null && !title.isEmpty()) {
                    titles.putIfAbsent(sourceId, title);
                }
            }
        }
        return titles;
    }

    private void addCitation(
            UUID sourceId,
            String explicitTitle,
            Map<UUID, String> catalogTitles,
            Map<UUID, ChatCitationView> cited) {
        if (sourceId == null) {
            return;
        }
        String resolvedTitle = !explicitTitle.isEmpty()
                ? explicitTitle
                : catalogTitles.getOrDefault(sourceId, "");
        if (resolvedTitle.isEmpty()) {
            return;
        }
        if (!cited.containsKey(sourceId) && cited.size() < MAX_CITATIONS) {
            cited.put(sourceId, new ChatCitationView(sourceId, resolvedTitle));
        }
    }

    private JsonNode parseTree(String json) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            return mapper.readTree(json);
        } catch (Exception ignored) {
            return null;
        }
    }

    private UUID parseUuid(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(raw.trim());
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private String normalizeTitle(String raw) {
        return raw == null ? "" : raw.trim();
    }

    private String extractOverviewHeadingTitle(String overviewMarkdown) {
        if (overviewMarkdown == null || overviewMarkdown.isBlank()) {
            return "";
        }
        int newline = overviewMarkdown.indexOf('\n');
        String firstLine = (newline >= 0 ? overviewMarkdown.substring(0, newline) : overviewMarkdown).trim();
        if (!firstLine.startsWith("# ")) {
            return "";
        }
        return firstLine.substring(2).trim();
    }
}
