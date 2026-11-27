package com.auralis.app.note;

import com.auralis.app.shared.error.DomainException;
import com.auralis.app.shared.security.AuthenticatedUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.net.URI;
import java.util.UUID;

import static org.springframework.http.HttpStatus.CREATED;
import static org.springframework.http.HttpStatus.NO_CONTENT;

@RestController
@RequestMapping("/api/notes")
public class NoteController {

    private final NoteService noteService;

    public NoteController(NoteService noteService) {
        this.noteService = noteService;
    }

    @PostMapping
    @ResponseStatus(CREATED)
    public ResponseEntity<NoteDtos.NoteResponse> create(
            @AuthenticationPrincipal AuthenticatedUser principal,
            @Valid @RequestBody NoteDtos.NoteCreateRequest request) {
        requireCreateVersion(request.baseVersion());
        NoteDtos.NoteResponse response = NoteDtos.NoteResponse.from(
                noteService.create(principal.userId(), request.command()));
        return ResponseEntity.status(CREATED)
                .location(URI.create("/api/notes/" + response.id()))
                .body(response);
    }

    @GetMapping
    public NoteDtos.NoteListResponse list(
            @AuthenticationPrincipal AuthenticatedUser principal,
            @RequestParam(required = false) UUID subjectId,
            @RequestParam(required = false) String cursor,
            @RequestParam(defaultValue = "100") @Min(1) @Max(200) int limit) {
        var page = noteService.list(principal.userId(), subjectId, cursor, limit);
        return new NoteDtos.NoteListResponse(
                page.items().stream().map(NoteDtos.NoteResponse::from).toList(),
                page.nextCursor(), page.hasMore());
    }

    @GetMapping("/{id}")
    public NoteDtos.NoteResponse get(
            @AuthenticationPrincipal AuthenticatedUser principal,
            @PathVariable UUID id) {
        return NoteDtos.NoteResponse.from(noteService.get(principal.userId(), id));
    }

    @PutMapping("/{id}")
    public NoteDtos.NoteResponse update(
            @AuthenticationPrincipal AuthenticatedUser principal,
            @PathVariable UUID id,
            @Valid @RequestBody NoteDtos.NoteUpdateRequest request) {
        return NoteDtos.NoteResponse.from(noteService.update(
                principal.userId(), id, request.baseVersion(), request.command()));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(NO_CONTENT)
    public ResponseEntity<Void> delete(
            @AuthenticationPrincipal AuthenticatedUser principal,
            @PathVariable UUID id,
            @Valid @RequestBody NoteDtos.NoteVersionRequest request) {
        noteService.delete(principal.userId(), id, request.baseVersion());
        return ResponseEntity.status(NO_CONTENT).build();
    }

    @PostMapping("/{id}/restore")
    public NoteDtos.NoteResponse restore(
            @AuthenticationPrincipal AuthenticatedUser principal,
            @PathVariable UUID id,
            @Valid @RequestBody NoteDtos.NoteVersionRequest request) {
        return NoteDtos.NoteResponse.from(noteService.restore(
                principal.userId(), id, request.baseVersion()));
    }

    private void requireCreateVersion(Long baseVersion) {
        if (baseVersion != 0) {
            throw new DomainException("VALIDATION_FAILED", "Create baseVersion must be 0");
        }
    }
}
