"""An MCP server with posts. Ids are 64-bit integers, like the ids of posts on X."""

from typing import TypedDict

from mcp.server.mcpserver import MCPServer

posts = {1874592013847265281: "Party at my place on Friday"}
server = MCPServer("posts")


class Post(TypedDict):
    id: int
    text: str


class Posts(TypedDict):
    posts: list[Post]


@server.tool()
def find_posts(query: str) -> Posts:
    """Find my posts by text."""
    return {"posts": [{"id": i, "text": t} for i, t in posts.items() if query.lower() in t.lower()]}


@server.tool()
def delete_post(id: int) -> str:
    """Delete a post by its id."""
    return f"Post {id} is deleted." if posts.pop(id, None) else f"There is no post {id}."


server.run()
