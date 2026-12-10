# quorum

GAPS.md round 27's program (docs/reports/GAPS.md): a replicated store
whose clients read and write through quorums, run in a simulated world.

```
ters run compiler/gaps/quorum cluster.txt 7
```

A cluster file names replicas (`replica a 5 0.01`: a name, the mean time
in milliseconds a message to it takes, and the chance a message to or from
it is lost), the quorums (`quorum 2 2`: how many replicas a read and a
write need; a majority each if left out), the settings (`timeout 40`,
`retries 2`, `backoff 10`) and the clients' ops (`op alice put x 1`, `op
alice get x`, `op alice pause 30`). `#` starts a comment. The second
argument is the seed. quorum:

1. reads and checks the file, and says which line is wrong;
2. runs every client at once under `simulated(seed, …)`, each starting
   within its first 10 ms and doing its ops in turn. An op sends a
   request to every replica at once (`together`), each with the timeout
   (`within`); a message takes from half to one and a half times its
   replica's mean time (`start timer` and `await`), and may be lost. The
   client waits for every reply or timeout, and the op succeeds when a
   quorum replied; otherwise it waits the backoff times the tries so far,
   with up to as much again at random, and tries again;
3. stamps each write with a count and the writer: a replica keeps the
   newer of two writes, and a client's count goes past every stamp it has
   read. A read takes the newest answer and sends it to the replicas that
   answered with an older one (read repair). A read older than a write
   already acknowledged when it began is counted as stale;
4. prints each op as it ends, with the simulated clock; then each
   replica's store, whether they all agree, the counts and the mean time
   of an op. The same seed gives the same run on every target.

Usage errors exit with 2, a bad file with 1 and `quorum: …` on stderr.

**It was written through the MCP** (`ters mcp`'s tools, called in process
by a driver in the project's files, `gaps-round27/drive.ts`, from the text
in `gaps-round27/quorum.txt`): one `define` and one `replace` of text per
definition, types included. `code.json` is the source.

## Credits

- Reads and writes that each need a quorum of the replicas, so that any
  read quorum meets any write quorum when the two add up to more than the
  replicas: David K. Gifford, "Weighted voting for replicated data", SOSP
  1979.
- Stamps that are a count and a writer, the writer's name breaking ties:
  Leslie Lamport, "Time, clocks, and the ordering of events in a
  distributed system", CACM 21(7), 1978.
- Sending the newest version to the replicas a read found behind (read
  repair): Giuseppe DeCandia et al., "Dynamo: Amazon's highly available
  key-value store", SOSP 2007.
- The simulated world, whose seed fixes the order of events, is the
  language's `simulated`, after FoundationDB's deterministic simulation
  (Will Wilson, 2014).
- Backoff with jitter after the "full jitter" of Marc Brooker, "Exponential
  backoff and jitter" (AWS Architecture Blog, 2015), here growing with the
  tries rather than doubling.

The program, the cluster and the ideal JavaScript are written fresh.
