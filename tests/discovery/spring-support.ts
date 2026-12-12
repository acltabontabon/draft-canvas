import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Fact, Link, Snapshot } from '../../src/discovery';

const ROOT = join(import.meta.dirname, '..', 'fixtures', 'sources', 'spring');

/** A fixture project as a reader over memory takes it: every file under `tests/fixtures/sources/spring/<name>`, by its path there. */
export function fixture(name: string): Record<string, string> {
  const root = join(ROOT, name);
  const files: Record<string, string> = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    files[relative(root, full).split(sep).join('/')] = readFileSync(full, 'utf8');
  }
  return files;
}

export const springFacts = (snapshot: Snapshot): Fact[] => snapshot.facts.filter((fact) => fact.by === 'spring');

/** The one fact of that kind and name, or the one within the fact called `within`. It throws when there is not exactly one. */
export function factOf(snapshot: Snapshot, kind: Fact['kind'], name: string, within?: string): Fact {
  const byId = new Map(snapshot.facts.map((fact) => [fact.id, fact]));
  const found = springFacts(snapshot).filter((fact) => fact.kind === kind && fact.name === name && (within === undefined || byId.get(fact.within ?? '')?.name === within));
  if (found.length !== 1) throw new Error(`${found.length} ${kind} facts are called ${name}${within ? ` within ${within}` : ''}`);
  return found[0]!;
}

/** Every link as `[from, kind, to, resolution]`, by name, sorted: `to` is a name, or `?key` for an end that was not found. */
export function linksOf(snapshot: Snapshot, kinds?: readonly Link['kind'][]): string[][] {
  const byId = new Map(snapshot.facts.map((fact) => [fact.id, fact]));
  return snapshot.links
    .filter((link) => link.by === 'spring' && (!kinds || kinds.includes(link.kind)))
    .map((link) => [byId.get(link.from)!.name, link.kind, typeof link.to === 'string' ? byId.get(link.to)!.name : `?${link.to.unresolved}`, link.resolution])
    .sort((a, b) => (a.join(' ') < b.join(' ') ? -1 : 1));
}

/** Facts as `kind name` lines under what each is within, for reading a whole snapshot at a glance. */
export function outline(snapshot: Snapshot): string[] {
  const facts = springFacts(snapshot);
  const children = new Map<string, Fact[]>();
  for (const fact of facts) children.set(fact.within ?? '', [...(children.get(fact.within ?? '') ?? []), fact]);
  const lines: string[] = [];
  const walk = (parent: string, depth: number): void => {
    for (const fact of (children.get(parent) ?? []).sort((a, b) => (`${a.kind} ${a.name}` < `${b.kind} ${b.name}` ? -1 : 1))) {
      lines.push(`${'  '.repeat(depth)}${fact.kind} ${fact.name}${fact.resolution === 'resolved' ? '' : ` (${fact.resolution})`}${fact.origin === 'inferred' ? ' [inferred]' : ''}`);
      walk(fact.id, depth + 1);
    }
  };
  walk('', 0);
  return lines;
}

/**
 * A snapshot as lines, for a table of small cases: `F kind "name" origin/resolution in=parent {attrs} why="…"`,
 * `L from -kind-> to origin/resolution why="…"`, `U path state "reason"`. Only what the Spring Boot reader said.
 */
export function lines(snapshot: Snapshot, keep: (line: string) => boolean = () => true): string[] {
  const byId = new Map(snapshot.facts.map((fact) => [fact.id, fact]));
  const out: string[] = [];
  for (const fact of springFacts(snapshot)) {
    out.push(`F ${fact.kind} "${fact.name}" ${fact.origin}/${fact.resolution}${fact.within ? ` in=${byId.get(fact.within)?.name}` : ''}${fact.attrs && Object.keys(fact.attrs).length ? ` ${JSON.stringify(fact.attrs)}` : ''}${fact.why ? ` why="${fact.why}"` : ''}`);
  }
  for (const link of snapshot.links) {
    if (link.by !== 'spring') continue;
    out.push(`L ${byId.get(link.from)?.name} -${link.kind}-> ${typeof link.to === 'string' ? byId.get(link.to)?.name : `?${link.to.unresolved}`} ${link.origin}/${link.resolution}${link.why ? ` why="${link.why}"` : ''}`);
  }
  for (const unit of snapshot.units) if (unit.provider === 'spring') out.push(`U ${unit.path} ${unit.state}${unit.reason ? ` "${unit.reason}"` : ''}`);
  return out.filter(keep).sort();
}

/** An application class in `pkg`, for a case that needs one. */
export const APPLICATION = (pkg = 'com.shop', name = 'App'): string => `package ${pkg};\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\n@SpringBootApplication\npublic class ${name} {}\n`;

/** Two thousand Java files in four applications, made here and never committed: a controller, a service, a repository, a listener and an entity for each of four hundred features. */
export const generatedSpring = (): Record<string, string> => {
  const files: Record<string, string> = { 'settings.gradle.kts': `rootProject.name = "generated"\ninclude(${[0, 1, 2, 3].map((app) => `":app${app}"`).join(', ')})\n` };
  for (let app = 0; app < 4; app += 1) {
    const base = `app${app}/src/main/java/com/shop/app${app}`;
    files[`app${app}/build.gradle.kts`] = 'dependencies { implementation("org.springframework.boot:spring-boot-starter-data-jpa") }\n';
    files[`app${app}/src/main/resources/application.yml`] = `spring:\n  application:\n    name: app${app}\n  datasource:\n    url: jdbc:postgresql://db${app}.internal:5432/app${app}\n  kafka:\n    bootstrap-servers: kafka.internal:9092\n`;
    files[`${base}/App${app}Application.java`] = `package com.shop.app${app};\n\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\n\n@SpringBootApplication\npublic class App${app}Application {\n}\n`;
    for (let feature = 0; feature < 100; feature += 1) {
      const pkg = `com.shop.app${app}.f${feature}`;
      const name = `F${feature}`;
      const at = `${base}/f${feature}`;
      const filler = Array.from({ length: 12 }, (_unused, index) => `    public String helper${index}(String input) {\n        if (input == null || input.isEmpty()) {\n            return "none";\n        }\n        return input.trim().toLowerCase() + ${index};\n    }\n`).join('\n');
      files[`${at}/${name}Controller.java`] = `package ${pkg};\n\nimport java.util.List;\nimport org.springframework.web.bind.annotation.GetMapping;\nimport org.springframework.web.bind.annotation.PathVariable;\nimport org.springframework.web.bind.annotation.PostMapping;\nimport org.springframework.web.bind.annotation.RequestMapping;\nimport org.springframework.web.bind.annotation.RestController;\n\n@RestController\n@RequestMapping("/api/app${app}/f${feature}")\npublic class ${name}Controller {\n\n    private final ${name}Service service;\n\n    public ${name}Controller(${name}Service service) {\n        this.service = service;\n    }\n\n    @GetMapping\n    public List<${name}> all() {\n        return service.all();\n    }\n\n    @GetMapping("/{id}")\n    public ${name} one(@PathVariable Long id) {\n        return service.one(id);\n    }\n\n    @PostMapping\n    public ${name} add() {\n        return service.add();\n    }\n\n${filler}}\n`;
      files[`${at}/${name}Service.java`] = `package ${pkg};\n\nimport java.util.List;\nimport org.springframework.kafka.core.KafkaTemplate;\nimport org.springframework.stereotype.Service;\n\n@Service\npublic class ${name}Service {\n\n    private final ${name}Repository repository;\n    private final KafkaTemplate<String, String> kafka;\n\n    public ${name}Service(${name}Repository repository, KafkaTemplate<String, String> kafka) {\n        this.repository = repository;\n        this.kafka = kafka;\n    }\n\n    public List<${name}> all() {\n        return repository.findAll();\n    }\n\n    public ${name} one(Long id) {\n        return repository.findById(id).orElseThrow();\n    }\n\n    public ${name} add() {\n        kafka.send("app${app}.f${feature}.added", "x");\n        return repository.save(new ${name}());\n    }\n\n${filler}}\n`;
      files[`${at}/${name}Repository.java`] = `package ${pkg};\n\nimport org.springframework.data.jpa.repository.JpaRepository;\n\npublic interface ${name}Repository extends JpaRepository<${name}, Long> {\n}\n`;
      files[`${at}/${name}Listener.java`] = `package ${pkg};\n\nimport org.springframework.kafka.annotation.KafkaListener;\nimport org.springframework.stereotype.Component;\n\n@Component\npublic class ${name}Listener {\n\n    private final ${name}Service service;\n\n    public ${name}Listener(${name}Service service) {\n        this.service = service;\n    }\n\n    @KafkaListener(topics = "app${(app + 1) % 4}.f${feature}.added")\n    public void on(String message) {\n        service.all();\n    }\n\n${filler}}\n`;
      files[`${at}/${name}.java`] = `package ${pkg};\n\nimport jakarta.persistence.Entity;\nimport jakarta.persistence.Id;\n\n@Entity\npublic class ${name} {\n\n    @Id\n    private Long id;\n\n    public Long getId() {\n        return id;\n    }\n\n${filler}}\n`;
    }
  }
  return files;
};
