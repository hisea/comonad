package main

import (
	"encoding/json"
	"fmt"
	"net/http"
)

type Item struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

func handler(w http.ResponseWriter, r *http.Request) {
	items := []Item{{Name: "apple", Count: 3}, {Name: "pear", Count: 5}}
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(items); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	fmt.Println("served", len(items), "items")
}
