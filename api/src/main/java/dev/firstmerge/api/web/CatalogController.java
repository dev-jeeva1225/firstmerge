package dev.firstmerge.api.web;

import dev.firstmerge.api.catalog.CatalogDao;
import dev.firstmerge.api.catalog.CatalogDao.IssueRow;
import dev.firstmerge.api.catalog.CatalogDao.RepoRow;
import java.util.List;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Read-only catalogue API. Anonymous visitors get the same data as static JSON (DECISIONS D11). */
@RestController
@RequestMapping("/api/v1")
class CatalogController {

    static final Set<String> STACKS = Set.of("Java", "Spring Boot", "Python", "FastAPI", "TypeScript", "React");

    private final CatalogDao dao;

    CatalogController(CatalogDao dao) {
        this.dao = dao;
    }

    @GetMapping("/repos")
    List<RepoRow> repos() {
        return dao.listRepos();
    }

    @GetMapping("/issues")
    List<IssueRow> issues(
            @RequestParam(required = false) String stack, @RequestParam(defaultValue = "50") int limit) {
        if (stack != null && !STACKS.contains(stack)) {
            throw new BadRequest("Unknown stack. Use one of: Java, Spring Boot, Python, FastAPI, TypeScript, React.");
        }
        if (limit < 1 || limit > 100) {
            throw new BadRequest("limit must be between 1 and 100.");
        }
        return dao.listIssues(stack, limit);
    }

    static class BadRequest extends RuntimeException {
        BadRequest(String message) {
            super(message);
        }
    }

    @ExceptionHandler(BadRequest.class)
    ProblemDetail badRequest(BadRequest e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, e.getMessage());
    }
}
