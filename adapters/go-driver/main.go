// JSON lines on stdin/stdout for bin/seams-lab.ts, driving the official Go SDK client
// (github.com/modelcontextprotocol/go-sdk). Same protocol as adapters/py_driver.py.
// Usage: go-driver '<server command as JSON list>' | '{"url": "..."}'
package main

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"iter"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

var outMu sync.Mutex

func out(v any) {
	b, _ := json.Marshal(v)
	outMu.Lock()
	defer outMu.Unlock()
	os.Stdout.Write(append(b, '\n'))
}

func sdkVersion() string {
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, d := range info.Deps {
			if d.Path == "github.com/modelcontextprotocol/go-sdk" {
				return d.Version
			}
		}
	}
	return "unknown"
}

// srvcancel: a slow handler that ran to its end leaves a line in the event log (handlerDone in bin/seams-lab.ts).
func handlerDone(kind, c string) {
	if p := os.Getenv("SEAMS_HANDLER_LOG"); c == "slow" && p != "" {
		if f, err := os.OpenFile(p, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644); err == nil {
			fmt.Fprintf(f, "handler done %s slow\n", kind)
			f.Close()
		}
	}
}

// elicit2 scenario (SEAMS_ELICIT=1): answer like elicitAnswer in bin/seams-lab.ts. Nil otherwise, so the client
// declares no elicitation capability.
func elicitHandler() func(context.Context, *mcp.ElicitRequest) (*mcp.ElicitResult, error) {
	if os.Getenv("SEAMS_ELICIT") == "" {
		return nil
	}
	re := regexp.MustCompile(`seams-case=(\w+) tag=(\w+) delay=(\d+)`)
	return func(_ context.Context, req *mcp.ElicitRequest) (*mcp.ElicitResult, error) {
		m := re.FindStringSubmatch(req.Params.Message)
		if m == nil {
			m = []string{"", "", "", "0"}
		}
		delay, _ := strconv.Atoi(m[3])
		time.Sleep(time.Duration(delay) * time.Millisecond)
		handlerDone("elicitation", m[1])
		switch m[1] {
		case "decline", "cancel":
			return &mcp.ElicitResult{Action: m[1]}, nil
		case "throw":
			return nil, errors.New("seams handler boom")
		case "url":
			return &mcp.ElicitResult{Action: "accept"}, nil
		case "invalid":
			return &mcp.ElicitResult{Action: "accept", Content: map[string]any{"name": m[2], "age": "thirty"}}, nil
		case "missing":
			return &mcp.ElicitResult{Action: "accept", Content: map[string]any{"age": 30}}, nil
		}
		return &mcp.ElicitResult{Action: "accept", Content: map[string]any{"name": m[2], "age": 30}}, nil
	}
}

// sampling scenario (SEAMS_SAMPLING=1): answer like sampleAnswer in bin/seams-lab.ts. The tools variant of the
// handler, so the client declares sampling.tools; nil otherwise (no sampling capability).
func samplingHandler() func(context.Context, *mcp.CreateMessageWithToolsRequest) (*mcp.CreateMessageWithToolsResult, error) {
	if os.Getenv("SEAMS_SAMPLING") == "" {
		return nil
	}
	re := regexp.MustCompile(`seams-case=(\w+)`)
	return func(_ context.Context, req *mcp.CreateMessageWithToolsRequest) (*mcp.CreateMessageWithToolsResult, error) {
		b, _ := json.Marshal(req.Params)
		var raw map[string]any
		json.Unmarshal(b, &raw)
		msgs, _ := json.Marshal(raw["messages"])
		m := re.FindStringSubmatch(string(msgs))
		if m == nil {
			m = []string{"", ""}
		}
		if m[1] == "throw" {
			return nil, errors.New("seams sampling boom")
		}
		if m[1] == "slow" {
			time.Sleep(3 * time.Second)
		}
		handlerDone("sampling", m[1])
		for _, k := range []string{"messages", "_meta", "task"} {
			delete(raw, k)
		}
		echo, _ := json.Marshal(raw)
		var content mcp.Content = &mcp.TextContent{Text: "seams-echo " + base64.RawURLEncoding.EncodeToString(echo)}
		if m[1] == "image" {
			content = &mcp.ImageContent{Data: []byte("fakepng"), MIMEType: "image/png"}
		}
		return &mcp.CreateMessageWithToolsResult{Role: "assistant", Model: "seams-fake-model", StopReason: "endTurn", Content: []mcp.Content{content}}, nil
	}
}

// logging scenario (SEAMS_LOGGING=1): server log messages go to the runner as {"event": {"kind": "log", ...}} lines.
func logHandler() func(context.Context, *mcp.LoggingMessageRequest) {
	if os.Getenv("SEAMS_LOGGING") == "" {
		return nil
	}
	return func(_ context.Context, req *mcp.LoggingMessageRequest) {
		out(map[string]any{"event": map[string]any{"kind": "log", "level": req.Params.Level, "logger": req.Params.Logger, "data": req.Params.Data}})
	}
}

type headerRT map[string]string

func (h headerRT) RoundTrip(req *http.Request) (*http.Response, error) {
	req = req.Clone(req.Context())
	for k, v := range h {
		req.Header.Set(k, v)
	}
	return http.DefaultTransport.RoundTrip(req)
}

func main() {
	ctx := context.Background()
	var transport mcp.Transport
	var target struct {
		URL     string
		Headers map[string]string
	}
	if json.Unmarshal([]byte(os.Args[1]), &target) == nil && target.URL != "" {
		t := &mcp.StreamableClientTransport{Endpoint: target.URL}
		// auth401: static headers through the transport's HTTPClient, the go-sdk's way to add them.
		if len(target.Headers) > 0 {
			t.HTTPClient = &http.Client{Transport: headerRT(target.Headers)}
		}
		transport = t
	} else {
		var cmdLine []string
		if err := json.Unmarshal([]byte(os.Args[1]), &cmdLine); err != nil {
			panic(err)
		}
		transport = &mcp.CommandTransport{Command: exec.Command(cmdLine[0], cmdLine[1:]...)}
	}
	// roots scenario: SEAMS_ROOTS=on keeps the SDK default capabilities (roots, listChanged) and adds the root;
	// SEAMS_ROOTS=none turns roots off the documented way (Capabilities: &ClientCapabilities{}).
	var caps *mcp.ClientCapabilities
	if os.Getenv("SEAMS_ROOTS") == "none" {
		caps = &mcp.ClientCapabilities{}
	}
	// subscribe scenario: the SDK's resource callbacks report to the runner as {"event": {...}} lines.
	client := mcp.NewClient(&mcp.Implementation{Name: "seams-lab", Version: "0.1.0"}, &mcp.ClientOptions{
		Capabilities: caps,
		ResourceUpdatedHandler: func(_ context.Context, req *mcp.ResourceUpdatedNotificationRequest) {
			out(map[string]any{"event": map[string]any{"kind": "updated", "uri": req.Params.URI}})
		},
		ResourceListChangedHandler: func(context.Context, *mcp.ResourceListChangedRequest) {
			out(map[string]any{"event": map[string]any{"kind": "list_changed"}})
		},
		ElicitationHandler:            elicitHandler(),
		CreateMessageWithToolsHandler: samplingHandler(),
		LoggingMessageHandler:         logHandler(),
	})
	if uri := os.Getenv("SEAMS_ROOTS_URI"); uri != "" {
		client.AddRoots(&mcp.Root{URI: uri, Name: "proj a"})
	}
	session, err := client.Connect(ctx, transport, nil)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	// What a host does before calling: list every tool (the iterator follows nextCursor).
	listed := map[string]bool{}
	for tool, err := range session.Tools(ctx, nil) {
		if err != nil {
			break
		}
		listed[tool.Name] = true
	}
	// timeoutcancel scenario: the caller's own deadline on the call's context.
	var timeout time.Duration
	if ms, err := strconv.Atoi(os.Getenv("SEAMS_TIMEOUT_MS")); err == nil {
		timeout = time.Duration(ms) * time.Millisecond
	}
	out(map[string]any{"ready": true, "version": sdkVersion(), "extras": []string{"tools.list", "prompts.list", "prompts.get", "resources.list", "resources.templates", "resources.read", "resources.subscribe", "resources.unsubscribe", "roots.set", "logging.events", "logging.setLevel", "complete"}})

	var mu sync.Mutex
	cancels := map[int]context.CancelFunc{}
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 1<<20), 1<<26)
	for scanner.Scan() {
		var msg struct {
			Op   string         `json:"op"`
			ID   int            `json:"id"`
			Name string         `json:"name"`
			Args map[string]any `json:"args"`
			// op "extra": the prompts/resources API (method "prompts.get" etc., arg the name or URI).
			Method string `json:"method"`
			Arg    string `json:"arg"`
		}
		if json.Unmarshal(scanner.Bytes(), &msg) != nil {
			continue
		}
		switch msg.Op {
		case "call":
			callCtx, cancel := context.WithCancel(ctx)
			if timeout > 0 {
				callCtx, cancel = context.WithTimeout(ctx, timeout)
			}
			mu.Lock()
			cancels[msg.ID] = cancel
			mu.Unlock()
			go func(id int, name string, args map[string]any) {
				defer cancel()
				if !listed[name] {
					out(map[string]any{"id": id, "error": "tool not in tools/list: " + name, "kind": "NotListed"})
					return
				}
				res, err := session.CallTool(callCtx, &mcp.CallToolParams{Name: name, Arguments: args})
				if err != nil {
					out(map[string]any{"id": id, "error": err.Error(), "kind": fmt.Sprintf("%T", err)})
					return
				}
				out(map[string]any{"id": id, "ok": res})
			}(msg.ID, msg.Name, msg.Args)
		case "extra":
			go func(id int, method, arg string) {
				if method == "roots.set" {
					var roots []*mcp.Root
					if err := json.Unmarshal([]byte(arg), &roots); err != nil {
						out(map[string]any{"id": id, "error": err.Error(), "kind": "BadArg"})
						return
					}
					client.AddRoots(roots...) // AddRoots replaces by URI and notifies connected sessions
					out(map[string]any{"id": id, "ok": struct{}{}})
					return
				}
				res, err := extra(ctx, session, method, arg)
				if err != nil {
					out(map[string]any{"id": id, "error": err.Error(), "kind": fmt.Sprintf("%T", err)})
					return
				}
				out(map[string]any{"id": id, "ok": res})
			}(msg.ID, msg.Method, msg.Arg)
		case "cancel":
			mu.Lock()
			if c, ok := cancels[msg.ID]; ok {
				c()
			}
			mu.Unlock()
		default:
			session.Close()
			return
		}
	}
	session.Close()
}

// The SDK's iterators (Prompts, Resources, ResourceTemplates) follow nextCursor; that is what a host lists with.
func all[T any](seq iter.Seq2[T, error]) ([]T, error) {
	var items []T
	for v, err := range seq {
		if err != nil {
			return items, err
		}
		items = append(items, v)
	}
	return items, nil
}

func extra(ctx context.Context, s *mcp.ClientSession, method, arg string) (any, error) {
	switch method {
	case "tools.list":
		return all(s.Tools(ctx, nil))
	case "prompts.list":
		return all(s.Prompts(ctx, nil))
	case "prompts.get":
		// arg is the name, or JSON {name, arguments} (promptget scenario).
		p := mcp.GetPromptParams{Name: arg}
		if strings.HasPrefix(arg, "{") {
			if err := json.Unmarshal([]byte(arg), &p); err != nil {
				return nil, err
			}
		}
		return s.GetPrompt(ctx, &p)
	case "resources.list":
		return all(s.Resources(ctx, nil))
	case "resources.templates":
		return all(s.ResourceTemplates(ctx, nil))
	case "resources.read":
		return s.ReadResource(ctx, &mcp.ReadResourceParams{URI: arg})
	case "resources.subscribe":
		return struct{}{}, s.Subscribe(ctx, &mcp.SubscribeParams{URI: arg})
	case "resources.unsubscribe":
		return struct{}{}, s.Unsubscribe(ctx, &mcp.UnsubscribeParams{URI: arg})
	case "logging.setLevel":
		return struct{}{}, s.SetLoggingLevel(ctx, &mcp.SetLoggingLevelParams{Level: mcp.LoggingLevel(arg)})
	case "complete":
		var p mcp.CompleteParams
		if err := json.Unmarshal([]byte(arg), &p); err != nil {
			return nil, err
		}
		return s.Complete(ctx, &p)
	}
	return nil, fmt.Errorf("unknown extra %q", method)
}
