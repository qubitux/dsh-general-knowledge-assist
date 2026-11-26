/**
 * Directed Acyclic Graph (DAG) validator and topological sorter for syllabus module prerequisites.
 * Detects missing prerequisites, duplicate module IDs, self-loops, and multi-node cycles.
 * @module dag
 */

import { DagCycleError, EduDomainError } from './errors.ts'
import { assertValidModuleId } from './path-guard.ts'
import type { SyllabusModule } from './types.ts'

/** Three-color DFS visitation states for cycle detection. */
const enum VisitState {
  /** Node has not been visited yet. */
  Unvisited = 0,
  /** Node is currently on the active recursion stack (grey). */
  Visiting = 1,
  /** Node and all of its descendants have been verified acyclic (black). */
  Visited = 2,
}

/**
 * Validate that a syllabus module list forms a well-formed acyclic DAG and return
 * modules in dependency-respecting topological order.
 * @param modules - Candidate syllabus modules submitted to `edu_plan`.
 * @returns Modules ordered so every prerequisite precedes its dependents.
 * @throws {EduDomainError} When module IDs are invalid, duplicated, or reference unknown prerequisites.
 * @throws {DagCycleError} When prerequisites form one or more directed cycles.
 */
export function validateAndSortSyllabusDag(modules: readonly SyllabusModule[]): SyllabusModule[] {
  if (modules.length === 0) {
    throw new EduDomainError('modules 至少需要包含 1 个学习模块。', 'EDU_DAG_MISSING_PREREQ')
  }

  /** Lookup table mapping each module ID to its validated module definition. */
  const moduleById = new Map<string, SyllabusModule>()
  for (const mod of modules) {
    /** Validated module ID. */
    const id = assertValidModuleId(mod.id)
    if (moduleById.has(id)) {
      throw new EduDomainError(`存在重复的模块 ID："${id}"。`, 'EDU_DUPLICATE_MODULE_ID')
    }
    moduleById.set(id, {
      ...mod,
      id,
      prerequisites: [...new Set(mod.prerequisites.map(dep => assertValidModuleId(dep)))],
    })
  }

  // Verify every declared prerequisite references an existing module in the syllabus.
  for (const mod of moduleById.values()) {
    for (const prereqId of mod.prerequisites) {
      if (!moduleById.has(prereqId)) {
        throw new EduDomainError(
          `模块 "${mod.id}" 引用了不存在的前置模块 "${prereqId}"。请先在 modules 中定义该前置模块。`,
          'EDU_DAG_MISSING_PREREQ',
        )
      }
      if (prereqId === mod.id) {
        throw new DagCycleError([mod.id, mod.id])
      }
    }
  }

  /** Visitation state map for 3-color DFS traversal. */
  const state = new Map<string, VisitState>()
  /** Active DFS path stack used to reconstruct the exact cycle chain on back-edge detection. */
  const stack: string[] = []
  /** Post-order topological list (prerequisites appear before dependents). */
  const sorted: SyllabusModule[] = []

  /**
   * Depth-first visit over prerequisite edges (`module -> prerequisite`).
   * @param nodeId - Current module ID being explored.
   */
  const visit = (nodeId: string): void => {
    state.set(nodeId, VisitState.Visiting)
    stack.push(nodeId)

    /** Current module record. */
    const current = moduleById.get(nodeId)!
    for (const prereqId of current.prerequisites) {
      /** Visitation state of the prerequisite node. */
      const depState = state.get(prereqId) ?? VisitState.Unvisited
      if (depState === VisitState.Visiting) {
        /** Index where the cycle begins on the active recursion stack. */
        const cycleStart = stack.indexOf(prereqId)
        /** Exact cycle path closed by repeating `prereqId` at the tail. */
        const cyclePath = [...stack.slice(cycleStart), prereqId]
        throw new DagCycleError(cyclePath)
      }
      if (depState === VisitState.Unvisited) {
        visit(prereqId)
      }
    }

    stack.pop()
    state.set(nodeId, VisitState.Visited)
    sorted.push(current)
  }

  for (const id of moduleById.keys()) {
    if ((state.get(id) ?? VisitState.Unvisited) === VisitState.Unvisited) {
      visit(id)
    }
  }

  return sorted
}
