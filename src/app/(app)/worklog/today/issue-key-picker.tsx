"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useIssueSearch } from "@/hooks/use-branches";
import { cn } from "@/lib/utils";
import { typedIssueKey } from "./lib/issue-key";

type IssueKeyPickerProps = {
  value: string;
  onChange: (jiraKey: string) => void;
  className?: string;
};

/**
 * Issue picker for a manual log-work line: search the synced issues by key or
 * summary, or use a typed key as-is when the issue is not in the cache yet.
 */
export function IssueKeyPicker({ value, onChange, className }: IssueKeyPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const term = useDebouncedValue(query, 250).trim();
  const search = useIssueSearch(open ? term : "");
  const results = search.data?.items ?? [];
  const typedKey = typedIssueKey(query);
  const showTypedKey = typedKey !== null && !results.some((item) => item.jiraKey === typedKey);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) setQuery("");
  }

  function select(jiraKey: string) {
    onChange(jiraKey);
    handleOpenChange(false);
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Mã issue"
          className={cn("h-8 w-56 cursor-pointer justify-start gap-2 font-mono", className)}
        >
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          {value ? (
            <span className="truncate">{value}</span>
          ) : (
            <span className="truncate font-sans text-muted-foreground">Tìm issue, ví dụ POS-123</span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(28rem,calc(100vw-2rem))] p-0">
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder="Gõ mã hoặc tên issue..."
            className="h-9 text-sm"
          />
          <CommandList className="max-h-72">
            {showTypedKey && (
              <CommandGroup heading="Mã đã gõ">
                <CommandItem value={`typed:${typedKey}`} onSelect={() => select(typedKey)} className="cursor-pointer gap-2">
                  <span className="font-mono text-sm font-semibold">{typedKey}</span>
                  <span className="text-xs text-muted-foreground">Dùng mã này</span>
                </CommandItem>
              </CommandGroup>
            )}
            {term.length >= 2 && search.isFetching && results.length === 0 && (
              <div className="space-y-1.5 p-2" aria-hidden="true">
                <Skeleton className="h-7 w-full" />
                <Skeleton className="h-7 w-full" />
              </div>
            )}
            {results.length > 0 && (
              <CommandGroup heading="Issue đã đồng bộ">
                {results.map((item) => (
                  <CommandItem
                    key={item.jiraKey}
                    value={`issue:${item.jiraKey}`}
                    onSelect={() => select(item.jiraKey)}
                    className="cursor-pointer gap-2"
                  >
                    <span className="shrink-0 font-mono text-xs font-semibold">{item.jiraKey}</span>
                    <span className="min-w-0 truncate text-sm">{item.summary}</span>
                    {item.status ? (
                      <Badge variant="neutral" className="ml-auto shrink-0 text-2xs font-normal">
                        {item.status}
                      </Badge>
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {term.length >= 2 && !search.isFetching && results.length === 0 && !showTypedKey && (
              <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                Không thấy issue nào. Gõ đúng mã issue (ví dụ POS-123) để dùng trực tiếp.
              </p>
            )}
            {query.trim().length < 2 && (
              <p className="px-3 py-4 text-center text-xs text-muted-foreground">Gõ ít nhất 2 ký tự để tìm.</p>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
