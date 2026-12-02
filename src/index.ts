import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { requireAuth, session, tokens } from "./auth";
import { changes, entries } from "./entries";
import { BadRequest, constraint, type AppEnv } from "./http";
import { exportRoute, importRoute } from "./io";
import { settings } from "./settings";
import { search, works } from "./works";

const app = new Hono<AppEnv>().basePath("/api");

app.onError((err, c) => {
  if (err instanceof BadRequest) return c.json({ error: err.message }, 400);
  if (err instanceof HTTPException) return err.getResponse();
  switch (constraint(err)) {
    case "unique":
      return c.json({ error: "conflicts with a stored record" }, 409);
    case "foreign_key":
      return c.json({ error: "refers to a work that does not exist" }, 400);
  }
  console.error(err);
  return c.json({ error: "internal error" }, 500);
});
app.notFound((c) => c.json({ error: "not found" }, 404));

// Public: lets apps check that a URL is a chapter-tracker before asking for a token.
app.get("/version", (c) => c.json({ api: 1, name: "chapter-tracker" }));
app.route("/session", session);

app.use("*", requireAuth);
app.route("/tokens", tokens);
app.route("/works", works);
app.route("/search", search);
app.route("/entries", entries);
app.route("/changes", changes);
app.route("/settings", settings);
app.route("/export", exportRoute);
app.route("/import", importRoute);

export default app;
